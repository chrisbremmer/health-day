import UIKit
import HealthKit
import Security
import Combine
import Network

private struct Destination: Codable {
    let origin: String
    let zone: String
    let token: String

    private static let item: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "HealthDay.background",
        kSecAttrAccount as String: "destination"
    ]

    func save() throws {
        try Self.erase()
        var query = Self.item
        query[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        query[kSecValueData as String] = try JSONEncoder().encode(self)
        guard SecItemAdd(query as CFDictionary, nil) == errSecSuccess else { throw URLError(.cannotCreateFile) }
    }

    static func load() throws -> Self {
        var query = item
        query[kSecReturnData as String] = true
        var value: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &value) == errSecSuccess,
              let data = value as? Data else { throw URLError(.userAuthenticationRequired) }
        return try JSONDecoder().decode(Self.self, from: data)
    }

    static func erase() throws {
        let result = SecItemDelete(item as CFDictionary)
        guard result == errSecSuccess || result == errSecItemNotFound else { throw URLError(.cannotRemoveFile) }
    }
}

@MainActor
final class Launch: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        Sync.shared.start()
        return true
    }
}

@MainActor
final class Sync: ObservableObject {
    static let shared = Sync()
    private let store = HKHealthStore()
    private let types = [HKQuantityType(.stepCount), HKQuantityType(.bodyMass)]
    private var observers = [HKObserverQuery]()
    private var transfer: Task<Void, Never>?
    private var registration: Task<Void, Never>?
    private var generation = UUID()
    private var waiting: [() -> Void] = []
    private var repeatRequested = false
    private var network: NWPathMonitor?
    private var offline = false
    private var unlockObserver: NSObjectProtocol?
    @Published private(set) var enabled = UserDefaults.standard.bool(forKey: "syncEnabled")
    @Published private(set) var last = UserDefaults.standard.object(forKey: "lastSent") as? Date
    @Published private(set) var message = ""
    @Published private(set) var destination = ""
    @Published private(set) var deliveryWarning = ""
    @Published private(set) var running = false

    func enable(origin: String, token: String, zone: String) {
        guard !enabled, Report.endpoint(origin) != nil, token.count == 64,
              token.allSatisfy({ "0123456789abcdef".contains($0) }) else { return }
        do {
            try Destination(origin: origin, zone: zone, token: token).save()
            UserDefaults.standard.set(true, forKey: "syncEnabled")
            enabled = true
            start()
            request()
        } catch { message = "Unable to save credentials. Sync is off." }
    }

    func start() {
        guard enabled, observers.isEmpty else { return }
        let id = generation
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { path in
            Task { @MainActor in
                guard self.generation == id else { return }
                let wasOffline = self.offline
                self.offline = path.status != .satisfied
                if wasOffline && !self.offline { self.request() }
            }
        }
        network = monitor
        monitor.start(queue: .main)
        unlockObserver = NotificationCenter.default.addObserver(
            forName: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil, queue: .main
        ) { _ in Task { @MainActor in Sync.shared.request() } }
        for type in types {
            let observer = HKObserverQuery(sampleType: type, predicate: nil) { _, done, error in
                Task { @MainActor in
                    guard id == self.generation else { done(); return }
                    if error != nil { self.deliveryWarning = "Health observer error. Reopen the app to retry." }
                    self.request(done)
                }
            }
            observers.append(observer)
            store.execute(observer)
        }
        let previous = registration
        registration = Task {
            await previous?.value
            guard generation == id else { return }
            do {
                for type in types {
                    try await store.enableBackgroundDelivery(for: type, frequency: .hourly)
                }
                deliveryWarning = ""
            } catch { deliveryWarning = "Background delivery unavailable. Open the app to sync." }
        }
    }

    func stop() {
        enabled = false
        UserDefaults.standard.removeObject(forKey: "syncEnabled")
        UserDefaults.standard.removeObject(forKey: "lastSent")
        generation = UUID()
        network?.cancel()
        network = nil
        offline = false
        transfer?.cancel()
        transfer = nil
        if let unlockObserver { NotificationCenter.default.removeObserver(unlockObserver) }
        unlockObserver = nil
        observers.forEach { store.stop($0) }
        observers.removeAll()
        let previous = registration
        registration = Task {
            await previous?.value
            try? await store.disableAllBackgroundDelivery()
        }
        last = nil
        destination = ""
        deliveryWarning = ""
        running = false
        repeatRequested = false
        finishCallbacks()
        do { try Destination.erase(); message = "Automatic sync off." }
        catch { message = "Sync off. Keychain cleanup failed. Revoke the token on the server." }
    }

    private func finishCallbacks() {
        let callbacks = waiting
        waiting.removeAll()
        callbacks.forEach { $0() }
    }

    func request(_ done: (() -> Void)? = nil) {
        guard enabled else { done?(); return }
        if let done { waiting.append(done) }
        if running { repeatRequested = true; return }
        running = true
        let id = generation
        transfer = Task {
            repeat {
                guard id == generation else { return }
                repeatRequested = false
                do {
                    let config = try Destination.load()
                    guard let url = Report.endpoint(config.origin), let zone = TimeZone(identifier: config.zone)
                    else { throw URLError(.badURL) }
                    destination = config.origin + " · " + config.zone
                    let report = try await HealthReader().read(count: 14, zone: zone, authorize: false)
                    guard generation == id else { return }
                    if report.days.isEmpty {
                        message = "No visible readings. Check permissions or unlock and retry."
                    } else {
                        try await report.upload(to: url, token: config.token)
                        guard generation == id else { return }
                        last = Date()
                        UserDefaults.standard.set(last, forKey: "lastSent")
                        message = "Server accepted the latest readings."
                    }
                } catch {
                    guard generation == id else { return }
                    message = "Upload unconfirmed. Retry on reconnect, unlock, next update or app open."
                }
            } while repeatRequested
            running = false
            finishCallbacks()
        }
    }
}
