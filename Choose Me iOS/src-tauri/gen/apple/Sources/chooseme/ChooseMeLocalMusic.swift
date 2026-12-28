// Only app-private paths produced by Rust. No network or library access.
import Foundation
import AVFoundation
import CoreMedia

private let maxMusicSeconds = 600.0
private let maxVideoSeconds = 300.0
private enum MusicError: Error { case invalid, unsupported, cancelled, exportFailed }
private func finite(_ value: CMTime) -> Double { CMTimeGetSeconds(value) }
private func seconds(_ value: Double) -> CMTime { CMTime(seconds: value, preferredTimescale: 60000) }
private func requireDuration(_ time: CMTime, _ max: Double) throws -> Double {
    let s = finite(time)
    guard s.isFinite, s > 0.02, s <= max else { throw MusicError.invalid }
    return s
}

final class ChooseMeMusicJob: @unchecked Sendable {
    private let lock = NSLock()
    private var cancelled = false
    private var session: AVAssetExportSession?
    func check() throws {
        lock.lock(); let stopped = cancelled; lock.unlock()
        if stopped { throw MusicError.cancelled }
    }
    func begin(_ session: AVAssetExportSession, completion: @escaping () -> Void) throws {
        lock.lock(); defer { lock.unlock() }
        guard !cancelled else { throw MusicError.cancelled }
        self.session = session
        session.exportAsynchronously(completionHandler: completion)
    }
    func cancel() {
        lock.lock(); cancelled = true; let active = session; lock.unlock()
        active?.cancelExport()
    }
}

enum ChooseMeMusicEngine {
    private static func export(_ composition: AVComposition, to output: URL, preset: String, type: AVFileType, mix: AVAudioMix?, job: ChooseMeMusicJob) async throws {
        try job.check()
        guard output.isFileURL, !FileManager.default.fileExists(atPath: output.path),
              let session = AVAssetExportSession(asset: composition, presetName: preset),
              session.supportedFileTypes.contains(type) else { throw MusicError.unsupported }
        session.outputURL = output
        session.outputFileType = type
        session.shouldOptimizeForNetworkUse = type == .mp4
        session.audioMix = mix
        session.fileLengthLimit = type == .mp4 ? 200 * 1024 * 1024 : 64 * 1024 * 1024
        session.metadata = [] // no metadata copied from selected media
        // Start/export and cancel may race; cancellation is checked again in callback.
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            do { try job.begin(session) { continuation.resume() } }
            catch { continuation.resume(throwing: error) }
        }
        try job.check()
        guard session.status == .completed else { throw MusicError.exportFailed }
    }
    static func extract(input: URL, output: URL, job: ChooseMeMusicJob) async throws -> Double {
        try job.check()
        let asset = AVURLAsset(url: input)
        guard try await !asset.load(.hasProtectedContent),
              let audio = try await asset.loadTracks(withMediaType: .audio).first else { throw MusicError.unsupported }
        let range = try await audio.load(.timeRange)
        _ = try requireDuration(range.duration, maxMusicSeconds)
        let composition = AVMutableComposition()
        guard let track = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { throw MusicError.unsupported }
        try track.insertTimeRange(range, of: audio, at: .zero)
        try await export(composition, to: output, preset: AVAssetExportPresetAppleM4A, type: .m4a, mix: nil, job: job)
        let result = AVURLAsset(url: output)
        guard try await !result.loadTracks(withMediaType: .audio).isEmpty else { throw MusicError.exportFailed }
        return try requireDuration(try await result.load(.duration), maxMusicSeconds + 0.25)
    }
    static func mix(video: URL, music: URL, output: URL, start: Double, length: Double, originalVolume: Double, musicVolume: Double, job: ChooseMeMusicJob) async throws -> Double {
        guard start.isFinite, length.isFinite, start >= 0, length > 0,
              originalVolume.isFinite, musicVolume.isFinite,
              (0...1).contains(originalVolume), (0...1).contains(musicVolume) else { throw MusicError.invalid }
        try job.check()
        let va = AVURLAsset(url: video), ma = AVURLAsset(url: music)
        guard try await !va.load(.hasProtectedContent), try await !ma.load(.hasProtectedContent),
              let sourceVideo = try await va.loadTracks(withMediaType: .video).first,
              let sourceMusic = try await ma.loadTracks(withMediaType: .audio).first else { throw MusicError.unsupported }
        let vr = try await sourceVideo.load(.timeRange), mr = try await sourceMusic.load(.timeRange)
        let vd = try requireDuration(vr.duration, maxVideoSeconds)
        let md = try requireDuration(mr.duration, maxMusicSeconds + 0.25)
        guard start < md, length <= md + 0.25 else { throw MusicError.invalid }
        let used = min(length, vd, md - start)
        guard used > 0.02 else { throw MusicError.invalid }
        let composition = AVMutableComposition()
        guard let videoTrack = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid),
              let musicTrack = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { throw MusicError.unsupported }
        try videoTrack.insertTimeRange(vr, of: sourceVideo, at: .zero)
        // Preserve orientation encoded in the source track (portrait/landscape).
        videoTrack.preferredTransform = try await sourceVideo.load(.preferredTransform)
        try musicTrack.insertTimeRange(CMTimeRange(start: CMTimeAdd(mr.start, seconds(start)), duration: seconds(used)), of: sourceMusic, at: .zero)
        var params: [AVAudioMixInputParameters] = []
        let musicParams = AVMutableAudioMixInputParameters(track: musicTrack)
        musicParams.setVolume(Float(musicVolume), at: .zero)
        params.append(musicParams)
        if let original = try await va.loadTracks(withMediaType: .audio).first {
            let or = try await original.load(.timeRange)
            let overlap = CMTimeRangeGetIntersection(vr, otherRange: or)
            if overlap.isValid && finite(overlap.duration) > 0.02 {
                guard let originalTrack = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { throw MusicError.unsupported }
                try originalTrack.insertTimeRange(overlap, of: original, at: CMTimeSubtract(overlap.start, vr.start))
                let originalParams = AVMutableAudioMixInputParameters(track: originalTrack)
                originalParams.setVolume(Float(originalVolume), at: .zero)
                params.append(originalParams)
            }
        }
        let audioMix = AVMutableAudioMix()
        audioMix.inputParameters = params
        try await export(composition, to: output, preset: AVAssetExportPresetHighestQuality, type: .mp4, mix: audioMix, job: job)
        let result = AVURLAsset(url: output)
        guard try await !result.loadTracks(withMediaType: .video).isEmpty,
              try await !result.loadTracks(withMediaType: .audio).isEmpty else { throw MusicError.exportFailed }
        let duration = try requireDuration(try await result.load(.duration), maxVideoSeconds + 0.5)
        guard abs(duration - vd) < 0.5 else { throw MusicError.exportFailed }
        return duration
    }
}

// C ABI called only by Rust after paths/size have been validated. Copy C strings immediately.
typealias MusicCompletion = @convention(c) (UInt64, Int32, Double) -> Void
private let jobsLock = NSLock()
private var jobs: [UInt64: ChooseMeMusicJob] = [:]
private func removeJob(_ id: UInt64) { jobsLock.lock(); jobs.removeValue(forKey: id); jobsLock.unlock() }
private func runMusic(_ id: UInt64, completion: @escaping MusicCompletion, operation: @escaping (ChooseMeMusicJob) async throws -> Double) {
    let job = ChooseMeMusicJob()
    jobsLock.lock()
    guard jobs[id] == nil else { jobsLock.unlock(); completion(id, 2, 0); return }
    jobs[id] = job
    jobsLock.unlock()
    Task {
        let status: Int32, duration: Double
        do { duration = try await operation(job); status = 0 }
        catch MusicError.cancelled { duration = 0; status = 1 }
        catch MusicError.invalid { duration = 0; status = 2 }
        catch MusicError.unsupported { duration = 0; status = 2 }
        catch { duration = 0; status = 3 }
        removeJob(id)
        completion(id, status, duration)
    }
}
@_cdecl("chooseme_music_extract")
func choosemeMusicExtract(_ input: UnsafePointer<CChar>, _ output: UnsafePointer<CChar>, _ id: UInt64, _ completion: @escaping MusicCompletion) {
    let source = URL(fileURLWithPath: String(cString: input)), destination = URL(fileURLWithPath: String(cString: output))
    runMusic(id, completion: completion) { job in try await ChooseMeMusicEngine.extract(input: source, output: destination, job: job) }
}
@_cdecl("chooseme_music_mix")
func choosemeMusicMix(_ video: UnsafePointer<CChar>, _ music: UnsafePointer<CChar>, _ output: UnsafePointer<CChar>, _ start: Double, _ length: Double, _ original: Double, _ volume: Double, _ id: UInt64, _ completion: @escaping MusicCompletion) {
    let v = URL(fileURLWithPath: String(cString: video)), m = URL(fileURLWithPath: String(cString: music)), o = URL(fileURLWithPath: String(cString: output))
    runMusic(id, completion: completion) { job in try await ChooseMeMusicEngine.mix(video: v, music: m, output: o, start: start, length: length, originalVolume: original, musicVolume: volume, job: job) }
}
@_cdecl("chooseme_music_cancel")
func choosemeMusicCancel(_ id: UInt64) {
    jobsLock.lock(); let job = jobs[id]; jobsLock.unlock(); job?.cancel()
}
