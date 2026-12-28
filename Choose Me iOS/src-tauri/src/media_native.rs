// Narrow iOS media-signing transport. No configurable endpoint, HTTP method,
// caller-supplied headers, cookies, redirects, or proxy. Firebase tokens are
// verified cryptographically by the existing production endpoint.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const SIGN_URL: &str = "https://choosemeapp.gtsarlu.com/api/cloudinary/sign-upload";
const PROJECT: &str = "choose-me-l1izsi";
const MAX_TOKEN_BYTES: usize = 15_993;
const MAX_RESPONSE_BYTES: usize = 16 * 1024;

#[derive(Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ResourceType {
    Image,
    Video,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaScope {
    Reportage,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SignBody<'a> {
    user_id: &'a str,
    resource_type: ResourceType,
    #[serde(skip_serializing_if = "Option::is_none")]
    scope: Option<MediaScope>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SignedUpload {
    cloud_name: String,
    api_key: String,
    signature: String,
    timestamp: i64,
    folder: String,
    public_id: String,
    resource_type: ResourceType,
}

fn epoch_seconds() -> Result<i64, String> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "Horloge de l’appareil invalide.".into())
        .and_then(|duration| i64::try_from(duration.as_secs()).map_err(|_| "Horloge de l’appareil invalide.".into()))
}

fn segment(input: &str, max: usize) -> bool {
    !input.is_empty()
        && input.len() <= max
        && input.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

pub(crate) fn token_has_matching_claims(token: &str, uid: &str, now: i64) -> bool {
    // Screening ONLY; we do not trust these claims to grant access. The POST
    // forwards the original bearer to the existing signed Firebase verifier.
    if !segment(uid, 128) || token.len() > MAX_TOKEN_BYTES {
        return false;
    }
    let parts: Vec<_> = token.split('.').collect();
    if parts.len() != 3 || parts.iter().any(|s| !segment(s, MAX_TOKEN_BYTES)) {
        return false;
    }
    let Ok(header) = URL_SAFE_NO_PAD.decode(parts[0]) else { return false };
    let Ok(claims) = URL_SAFE_NO_PAD.decode(parts[1]) else { return false };
    let Ok(header) = serde_json::from_slice::<serde_json::Value>(&header) else { return false };
    let Ok(claims) = serde_json::from_slice::<serde_json::Value>(&claims) else { return false };
    let (Some(exp), Some(iat), Some(auth_time)) = (
        claims["exp"].as_i64(),
        claims["iat"].as_i64(),
        claims["auth_time"].as_i64(),
    ) else { return false };
    header["alg"].as_str() == Some("RS256")
        && header["kid"].as_str().is_some_and(|kid| !kid.is_empty() && kid.len() <= 256)
        && claims["sub"].as_str() == Some(uid)
        && claims["aud"].as_str() == Some(PROJECT)
        && claims["iss"].as_str() == Some("https://securetoken.google.com/choose-me-l1izsi")
        && exp > now && exp > iat && iat <= now.saturating_add(60)
        && auth_time <= now.saturating_add(60)
}

fn validate_response(
    value: &SignedUpload,
    uid: &str,
    kind: ResourceType,
    scope: Option<MediaScope>,
    now: i64,
) -> bool {
    let folder = match (scope, kind) {
        (Some(MediaScope::Reportage), _) => format!("choose-me/reportages/{uid}"),
        (None, ResourceType::Video) => format!("choose-me/performances/{uid}"),
        (None, ResourceType::Image) => format!("choose-me/profiles/{uid}"),
    };
    value.resource_type == kind
        && segment(&value.cloud_name, 80)
        && (5..=40).contains(&value.api_key.len())
        && value.api_key.bytes().all(|b| b.is_ascii_digit())
        && (40..=64).contains(&value.signature.len())
        && value.signature.bytes().all(|b| b.is_ascii_hexdigit())
        && value.timestamp.abs_diff(now) < 600
        && value.folder == folder
        && segment(&value.public_id, 128)
}

#[tauri::command]
pub async fn sign_media_upload(
    uid: String,
    resource_type: ResourceType,
    scope: Option<MediaScope>,
    token: String,
) -> Result<SignedUpload, String> {
    let now = epoch_seconds()?;
    if !token_has_matching_claims(&token, &uid, now) {
        return Err("Session média invalide ou expirée.".into());
    }

    let client = reqwest::Client::builder()
        .tls_backend_native()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .no_proxy()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|_| "Transport sécurisé indisponible.".to_string())?;
    let response = client
        .post(SIGN_URL)
        .bearer_auth(&token)
        .header(reqwest::header::ACCEPT, "application/json")
        .json(&SignBody { user_id: &uid, resource_type, scope })
        .send()
        .await
        .map_err(|_| "Le serveur média est inaccessible.".to_string())?;

    if response.status() != reqwest::StatusCode::OK {
        return Err(match response.status().as_u16() {
            401 | 403 => "Session média refusée par le serveur.",
            429 => "Trop de demandes média. Réessayez plus tard.",
            _ => "Impossible de préparer l’envoi du média.",
        }.into());
    }
    if !response.headers().get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.split(';').next().is_some_and(|m| m.trim().eq_ignore_ascii_case("application/json")))
        || response.content_length().is_some_and(|n| n > MAX_RESPONSE_BYTES as u64)
    {
        return Err("Réponse média invalide.".into());
    }
    let mut stream = response.bytes_stream();
    let mut bytes = Vec::with_capacity(2048);
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| "Réponse média interrompue.".to_string())?;
        if chunk.len() > MAX_RESPONSE_BYTES.saturating_sub(bytes.len()) {
            return Err("Réponse média trop volumineuse.".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let signed: SignedUpload = serde_json::from_slice(&bytes)
        .map_err(|_| "Réponse média invalide.".to_string())?;
    let now = epoch_seconds()?;
    if !token_has_matching_claims(&token, &uid, now)
        || !validate_response(&signed, &uid, resource_type, scope, now)
    {
        return Err("Signature Cloudinary invalide ou expirée.".into());
    }

    Ok(signed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn token(uid: &str, project: &str, exp: i64) -> String {
        let header = serde_json::json!({"alg":"RS256","kid":"fixture-key"});
        let claims = serde_json::json!({
            "sub":uid, "aud":project, "iss":format!("https://securetoken.google.com/{project}"),
            "exp":exp, "iat":1000, "auth_time":1000
        });
        // Synthetic fixture only for checking local form; never sent to the server.
        format!("{}.{}.{}", URL_SAFE_NO_PAD.encode(header.to_string()),
            URL_SAFE_NO_PAD.encode(claims.to_string()), URL_SAFE_NO_PAD.encode("fixture"))
    }

    #[test]
    fn rejects_mismatched_uid_project_expiry_and_header_injection() {
        assert!(token_has_matching_claims(&token("alice", PROJECT, 2000), "alice", 1500));
        assert!(!token_has_matching_claims(&token("alice", PROJECT, 2000), "bob", 1500));
        assert!(!token_has_matching_claims(&token("alice", "wrong-project", 2000), "alice", 1500));
        assert!(!token_has_matching_claims(&token("alice", PROJECT, 1500), "alice", 1500));
        assert!(!token_has_matching_claims("a.b.c\r\nOrigin:evil", "alice", 1500));
        assert!(!token_has_matching_claims(&"a".repeat(MAX_TOKEN_BYTES + 1), "alice", 1500));
        assert!(!token_has_matching_claims(&token("../alice", PROJECT, 2000), "../alice", 1500));
    }

    #[test]
    fn validates_exact_folder_scope_and_response_fields() {
        let mut signed = SignedUpload {
            cloud_name: "cloud_fixture".into(), api_key: "12345".into(),
            signature: "a".repeat(40), timestamp: 1000,
            folder: "choose-me/reportages/alice".into(), public_id: "performance_1".into(),
            resource_type: ResourceType::Video,
        };
        assert!(validate_response(&signed,"alice",ResourceType::Video,Some(MediaScope::Reportage),1001));
        assert!(!validate_response(&signed,"bob",ResourceType::Video,Some(MediaScope::Reportage),1001));
        assert!(!validate_response(&signed,"alice",ResourceType::Video,None,1001));
        assert!(!validate_response(&signed,"alice",ResourceType::Image,Some(MediaScope::Reportage),1001));
        assert!(!validate_response(&signed,"alice",ResourceType::Video,Some(MediaScope::Reportage),1600));
        signed.cloud_name = "../not-a-cloud".into();
        assert!(!validate_response(&signed,"alice",ResourceType::Video,Some(MediaScope::Reportage),1001));
    }

    #[test]
    fn response_does_not_accept_extra_secret_fields() {
        let value = serde_json::json!({
            "cloudName":"cloud_fixture","apiKey":"12345","signature":"a".repeat(40),
            "timestamp":1000,"folder":"choose-me/profiles/alice","publicId":"profile_1",
            "resourceType":"image","apiSecret":"not-allowed"
        });
        assert!(serde_json::from_value::<SignedUpload>(value).is_err());
    }
}
