import Foundation
import UIKit
import AVFoundation
import Photos
import Tauri

struct DevicePermissionStatus: Codable {
 let camera: String
 let microphone: String
 let storage: String
 let location: String
 let notifications: String
}
private struct SettingsResult: Codable { let opened: Bool }
private func captureStatus(_ value: AVAuthorizationStatus) -> String {
 switch value {
 case .authorized: return "granted"
 case .denied: return "denied"
 case .restricted: return "restricted"
 case .notDetermined: return "prompt"
 @unknown default: return "unknown"
 }
}
private func photoStatus(_ value: PHAuthorizationStatus) -> String {
 // HTML/file picker requires no broad library grant. If OS previously granted
 // limited or full access, report the true existing scope, never extend it.
 switch value {
 case .authorized: return "granted"
 case .limited: return "limited"
 case .denied, .restricted, .notDetermined: return "picker"
 @unknown default: return "picker"
 }
}
private final class ChooseMePermissionsPlugin: Plugin {
 @objc public func status(_ invoke: Invoke) {
  // SwiftRs builds the plugin's library for iOS 13, even though the app requires 15.
  // Query the OS read-only status on both code paths; never request broad library access.
  let photoAuthorization: PHAuthorizationStatus
  if #available(iOS 14.0, *) {
   photoAuthorization = PHPhotoLibrary.authorizationStatus(for: .readWrite)
  } else {
   photoAuthorization = PHPhotoLibrary.authorizationStatus()
  }
  invoke.resolve(DevicePermissionStatus(
    camera: captureStatus(AVCaptureDevice.authorizationStatus(for: .video)),
    microphone: captureStatus(AVCaptureDevice.authorizationStatus(for: .audio)),
    storage: photoStatus(photoAuthorization),
    location: "unsupported", notifications: "unsupported"))
 }
 @objc public func openSettings(_ invoke: Invoke) {
  DispatchQueue.main.async {
   guard let url = URL(string: UIApplication.openSettingsURLString) else { invoke.resolve(SettingsResult(opened:false)); return }
   UIApplication.shared.open(url, options: [:]) { opened in invoke.resolve(SettingsResult(opened: opened)) }
  }
 }
}
@_cdecl("init_plugin_chooseme_permissions")
public func initPermissionPlugin() -> Plugin { ChooseMePermissionsPlugin() }
