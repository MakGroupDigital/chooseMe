// Dedicated Firebase Function transport. No arbitrary host, method or headers.
// Never logs bearer, Apple authorization code, or body.
use futures_util::StreamExt;
use serde_json::Value;
use std::time::{Duration,SystemTime,UNIX_EPOCH};
const URL: &str="https://us-central1-choose-me-l1izsi.cloudfunctions.net/chooseMeComplianceV2";
const MAX_BODY: usize=16*1024;
const MAX_RESPONSE: usize=256*1024;
fn action_allowed(v:&Value)->bool{
    matches!(v.get("action").and_then(Value::as_str),Some(
        "deletion-submit"|"deletion-status"|"apple-revoke"|"operator-deletion-queue"|"operator-approve-plan"|
        "operator-review-queue"|"review-sign"|"review-confirm"|"review-text"|"review-status"|"review-decide-content"|"review-publish-content"|"review-stage"|"review-decide"|"review-publish"|"review-exclude"))
}
#[tauri::command]
pub async fn compliance_request(uid:String,token:String,body:Value)->Result<Value,String>{
    let now=SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_|"CLOCK_INVALID")?.as_secs() as i64;
    if !crate::media_native::token_has_matching_claims(&token,&uid,now)||!action_allowed(&body)||!body.is_object()||body.to_string().len()>MAX_BODY{
        return Err("INVALID_REQUEST".into());
    }
    let client=reqwest::Client::builder().tls_backend_native().https_only(true).redirect(reqwest::redirect::Policy::none()).retry(reqwest::retry::never()).no_proxy().connect_timeout(Duration::from_secs(10)).timeout(Duration::from_secs(45)).build().map_err(|_|"NETWORK")?;
    let response=client.post(URL).bearer_auth(token).json(&body).send().await.map_err(|_|"NETWORK")?;
    let code=response.status();
    if !response.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v|v.to_str().ok()).is_some_and(|v|v.to_ascii_lowercase().starts_with("application/json"))||response.content_length().is_some_and(|n|n>MAX_RESPONSE as u64){
        return Err("SERVER_RESPONSE_INVALID".into());
    }
    let mut data=Vec::new();let mut stream=response.bytes_stream();
    while let Some(chunk)=stream.next().await{let bytes=chunk.map_err(|_|"NETWORK")?;if data.len()+bytes.len()>MAX_RESPONSE{return Err("SERVER_RESPONSE_INVALID".into());}data.extend_from_slice(&bytes);}
    let json:Value=serde_json::from_slice(&data).map_err(|_|"SERVER_RESPONSE_INVALID")?;
    if !code.is_success(){
        let error=json.get("error").and_then(Value::as_str).filter(|s|!s.is_empty()&&s.len()<100&&s.bytes().all(|b|b.is_ascii_uppercase()||b==b'_')).unwrap_or("REQUEST_REFUSED");
        return Err(error.to_owned());
    }
    if !json.is_object(){return Err("SERVER_RESPONSE_INVALID".into());}
    Ok(json)
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test] fn fixed_actions(){assert!(action_allowed(&serde_json::json!({"action":"deletion-submit"})));assert!(!action_allowed(&serde_json::json!({"action":"http://invalid"})));assert!(!action_allowed(&serde_json::json!({"action":"delete-user"})));}
}
