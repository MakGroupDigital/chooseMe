import AuthenticationServices
import CryptoKit
import Security
import Foundation
import UIKit
import Tauri
import SwiftRs

// TLS is enforced by HTTPS + system trust. Do not follow a token endpoint redirect.
private final class NoRedirect: NSObject, URLSessionTaskDelegate {
  func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
    completionHandler(nil)
  }
}
struct AuthResult: Codable {
  let ok: Bool
  var error: String? = nil
  var idToken: String? = nil
  var rawNonce: String? = nil
  var displayName: String? = nil
  var deletionAuthorizationCode: String? = nil
}
struct AuthAvailability: Codable { let google: Bool; let apple: Bool }
private struct GoogleToken: Decodable { let id_token: String }

private final class ChooseMeAuthPlugin: Plugin, ASWebAuthenticationPresentationContextProviding, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
  private var pending: Invoke?
  private var anchor: ASPresentationAnchor?
  private var webSession: ASWebAuthenticationSession?
  private var appleController: ASAuthorizationController?
  private var appleNonce: String?
  private var appleState: String?
  private var appleDeletionMode = false
  private var generation = UUID()

  private let googleHost = "apps.googleusercontent.com"
  private let expectedBundle = "com.mycompany.chooseme"
  private let allowedGoogleClient = "5765431920-ga3uofb4nrp1f69sj7cfmfni82aiu21h.apps.googleusercontent.com"
  private let allowedRedirectPath = "/oauth2redirect"

  private var googleConfig: (client: String, scheme: String, redirect: String)? {
    guard Bundle.main.bundleIdentifier == expectedBundle,
      Bundle.main.object(forInfoDictionaryKey: "ChooseMeGoogleBundleId") as? String == expectedBundle,
      let client = Bundle.main.object(forInfoDictionaryKey: "ChooseMeGoogleClientId") as? String,
      client == allowedGoogleClient else { return nil }
    let scheme = client.split(separator: ".").reversed().joined(separator: ".")
    let urlTypes = Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String:Any]] ?? []
    guard urlTypes.contains(where: { ($0["CFBundleURLSchemes"] as? [String])?.contains(scheme) == true }) else { return nil }
    return (client, scheme, scheme + ":" + allowedRedirectPath)
  }
  private var appleEnabled: Bool {
    // The flag is set only by the release integrator after capability, provider and revocation validation.
    Bundle.main.bundleIdentifier == expectedBundle &&
    (Bundle.main.object(forInfoDictionaryKey: "ChooseMeAppleAuthEnabled") as? Bool == true)
  }

  @objc public func status(_ invoke: Invoke) {
    invoke.resolve(AuthAvailability(google: googleConfig != nil, apple: appleEnabled))
  }
  private func begin(_ invoke: Invoke) -> Bool {
    guard pending == nil else { invoke.resolve(AuthResult(ok: false, error: "IN_PROGRESS")); return false }
    guard let window = invoke.presentingViewController()?.viewIfLoaded?.window else {
      invoke.resolve(AuthResult(ok: false, error: "NO_WINDOW")); return false
    }
    anchor = window
    pending = invoke
    generation = UUID()
    return true
  }
  private func finish(_ result: AuthResult) {
    let target = pending
    pending = nil
    generation = UUID()
    webSession = nil
    appleController = nil
    appleNonce = nil
    appleState = nil
    appleDeletionMode = false
    anchor = nil
    target?.resolve(result)
  }
  private func fail(_ error: String) { finish(AuthResult(ok: false, error: error)) }
  static func randomURLSafe() -> String? {
    var data = Data(count: 32)
    let status = data.withUnsafeMutableBytes { raw in
      SecRandomCopyBytes(kSecRandomDefault, 32, raw.baseAddress!)
    }
    return status == errSecSuccess ? base64url(data) : nil
  }
  static func base64url(_ bytes: Data) -> String {
    bytes.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
  }
  static func sha256(_ value: String) -> Data { Data(SHA256.hash(data: Data(value.utf8))) }
  static func form(_ fields: [(String,String)]) -> Data {
    // RFC 3986 percent encoding including literal '+', '&' and '='.
    let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
    return Data(fields.map { ($0.0.addingPercentEncoding(withAllowedCharacters: allowed) ?? "") + "=" + ($0.1.addingPercentEncoding(withAllowedCharacters: allowed) ?? "") }.joined(separator: "&").utf8)
  }
  static func claims(_ token: String) -> [String:Any]? {
    guard token.utf8.count < 65_536 else { return nil }
    let parts = token.split(separator: ".", omittingEmptySubsequences: false)
    guard parts.count == 3, parts.allSatisfy({ !$0.isEmpty }) else { return nil }
    var value = parts[1].replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    value += String(repeating: "=", count: (4 - value.count % 4) % 4)
    guard let data = Data(base64Encoded: value) else { return nil }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String:Any]
  }
  static func validGoogleClaims(_ token: String, client: String, nonce: String) -> Bool {
    // Unverified claims are preliminary consistency checks only. Firebase validates the signature,
    // authorized audience/provider and expiry before the account is authenticated.
    guard let c = claims(token), let issuer = c["iss"] as? String,
      ["accounts.google.com", "https://accounts.google.com"].contains(issuer),
      let audience = c["aud"] as? String, audience == client,
      let received = c["nonce"] as? String, received == nonce,
      let expiry = c["exp"] as? NSNumber, expiry.doubleValue > Date().timeIntervalSince1970,
      let sub = c["sub"] as? String, !sub.isEmpty else { return false }
    return true
  }
  static func authorizationCode(_ url: URL, scheme: String, path: String, state: String) -> String? {
    guard url.scheme == scheme, url.host == nil, url.path == path,
      url.fragment == nil, let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
      !items.contains(where: { $0.name == "error" }) else { return nil }
    let states = items.filter { $0.name == "state" }
    let codes = items.filter { $0.name == "code" }
    guard states.count == 1, states[0].value == state, codes.count == 1, let code = codes[0].value,
      !code.isEmpty, code.utf8.count < 8192 else { return nil }
    return code
  }

  @objc public func google(_ invoke: Invoke) {
    DispatchQueue.main.async {
      guard let cfg = self.googleConfig else { invoke.resolve(AuthResult(ok: false, error: "GOOGLE_NOT_CONFIGURED")); return }
      guard self.begin(invoke) else { return }
      guard let state = Self.randomURLSafe(), let verifier = Self.randomURLSafe(), let nonce = Self.randomURLSafe() else {
        self.fail("RANDOM_FAILED"); return
      }
      var url = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
      url.queryItems = [
        URLQueryItem(name:"client_id",value:cfg.client), URLQueryItem(name:"redirect_uri",value:cfg.redirect),
        URLQueryItem(name:"response_type",value:"code"), URLQueryItem(name:"scope",value:"openid email profile"),
        URLQueryItem(name:"state",value:state), URLQueryItem(name:"nonce",value:nonce),
        URLQueryItem(name:"code_challenge",value:Self.base64url(Self.sha256(verifier))),
        URLQueryItem(name:"code_challenge_method",value:"S256"), URLQueryItem(name:"prompt",value:"select_account")
      ]
      guard let authURL = url.url else { self.fail("NATIVE_FAILED"); return }
      let requestGeneration = self.generation
      let session = ASWebAuthenticationSession(url: authURL, callbackURLScheme: cfg.scheme) { [weak self] callback, error in
        DispatchQueue.main.async {
          guard let self = self, self.generation == requestGeneration, self.pending != nil else { return }
          if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin {
            self.fail("CANCELED"); return
          }
          guard error == nil, let callback = callback,
                let code = Self.authorizationCode(callback, scheme: cfg.scheme, path: self.allowedRedirectPath, state: state)
          else { self.fail("INVALID_CALLBACK"); return }
          self.exchange(code:code, verifier:verifier, nonce:nonce, client:cfg.client, redirect:cfg.redirect, generation:requestGeneration)
        }
      }
      session.presentationContextProvider = self
      // System-controlled browser session; no embedded WKWebView or password read.
      session.prefersEphemeralWebBrowserSession = true
      self.webSession = session
      if !session.start() { self.fail("NATIVE_FAILED") }
    }
  }
  private func exchange(code: String, verifier: String, nonce: String, client: String, redirect: String, generation: UUID) {
    var request = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!)
    request.httpMethod = "POST"
    request.timeoutInterval = 30
    request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField:"Content-Type")
    request.setValue("application/json", forHTTPHeaderField:"Accept")
    request.httpBody = Self.form([("client_id",client),("code",code),("code_verifier",verifier),("redirect_uri",redirect),("grant_type","authorization_code")])
    let config = URLSessionConfiguration.ephemeral
    config.httpCookieStorage = nil
    config.urlCache = nil
    config.timeoutIntervalForResource = 45
    let session = URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
    session.dataTask(with: request) { [weak self] data, response, error in
      session.finishTasksAndInvalidate()
      DispatchQueue.main.async {
        guard let self = self, self.generation == generation, self.pending != nil else { return }
        guard error == nil else { self.fail("NETWORK"); return }
        guard let http = response as? HTTPURLResponse, http.statusCode == 200,
          let data = data, data.count <= 65_536,
          let token = try? JSONDecoder().decode(GoogleToken.self, from: data),
          Self.validGoogleClaims(token.id_token, client: client, nonce: nonce)
        else { self.fail("GOOGLE_TOKEN_REJECTED"); return }
        // Never persist or return Google access/refresh tokens; the Firebase exchange uses only ID token.
        self.finish(AuthResult(ok: true, idToken: token.id_token))
      }
    }.resume()
  }

  @objc public func apple(_ invoke: Invoke) { beginApple(invoke, deletionMode: false) }
  @objc public func appleDeletion(_ invoke: Invoke) { beginApple(invoke, deletionMode: true) }
  private func beginApple(_ invoke: Invoke, deletionMode: Bool) {
    DispatchQueue.main.async {
      guard self.appleEnabled else { invoke.resolve(AuthResult(ok:false,error:"APPLE_NOT_CONFIGURED")); return }
      guard self.begin(invoke) else { return }
      guard let nonce = Self.randomURLSafe(), let state = Self.randomURLSafe() else { self.fail("RANDOM_FAILED"); return }
      self.appleDeletionMode = deletionMode
      self.appleNonce = nonce
      self.appleState = state
      let request = ASAuthorizationAppleIDProvider().createRequest()
      request.requestedScopes = [.email, .fullName]
      request.nonce = Self.sha256(nonce).map { String(format: "%02x", $0) }.joined()
      request.state = state
      let controller = ASAuthorizationController(authorizationRequests: [request])
      controller.delegate = self
      controller.presentationContextProvider = self
      self.appleController = controller
      controller.performRequests()
    }
  }
  func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
    DispatchQueue.main.async {
      guard self.pending != nil, controller === self.appleController else { return }
      guard let cred = authorization.credential as? ASAuthorizationAppleIDCredential,
        let nonce = self.appleNonce, let state = self.appleState, cred.state == state,
        let data = cred.identityToken, let token = String(data:data, encoding:.utf8),
        let claims = Self.claims(token), claims["iss"] as? String == "https://appleid.apple.com",
        claims["aud"] as? String == self.expectedBundle,
        claims["nonce"] as? String == Self.sha256(nonce).map({String(format:"%02x",$0)}).joined(),
        let expiry = claims["exp"] as? NSNumber, expiry.doubleValue > Date().timeIntervalSince1970
      else { self.fail("APPLE_TOKEN_REJECTED"); return }
      let name = cred.fullName.map { PersonNameComponentsFormatter.localizedString(from: $0, style: .default, options: []) }
      if self.appleDeletionMode {
        guard let codeData = cred.authorizationCode, let code = String(data: codeData, encoding: .utf8), !code.isEmpty, code.utf8.count <= 4096 else { self.fail("APPLE_CODE_REQUIRED"); return }
        self.finish(AuthResult(ok:true,idToken:token,rawNonce:nonce,deletionAuthorizationCode:code))
      } else {
        self.finish(AuthResult(ok:true,idToken:token,rawNonce:nonce,displayName:name))
      }
    }
  }
  func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
    DispatchQueue.main.async {
      guard self.pending != nil, controller === self.appleController else { return }
      self.fail((error as? ASAuthorizationError)?.code == .canceled ? "CANCELED" : "APPLE_FAILED")
    }
  }
  func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { anchor! }
  func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor { anchor! }
}
@_cdecl("init_plugin_chooseme_auth")
public func initPlugin() -> Plugin { ChooseMeAuthPlugin() }
