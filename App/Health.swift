import HealthKit

struct HealthReader {
    private let store = HKHealthStore()
    private let steps = HKQuantityType(.stepCount)
    private let mass = HKQuantityType(.bodyMass)

    func read(count: Int, zone: TimeZone) async throws -> Report {
        guard HKHealthStore.isHealthDataAvailable() else { throw CocoaError(.featureUnsupported) }
        try await store.requestAuthorization(toShare: [], read: [steps, mass])
        var days = [Day]()
        for (date, window) in Report.windows(now: Date(), zone: zone, count: count) {
            let total = try await value(steps, window, .cumulativeSum, .count())
            let pounds = try await value(mass, window, .discreteAverage, .pound())
            if total != nil || pounds != nil {
                days.append(Day(date: date, steps: total.map { Int($0.rounded()) },
                                weight_lb: pounds.map { ($0 * 10).rounded() / 10 }))
            }
        }
        return Report(zone: zone.identifier, days: days)
    }

    private func value(_ type: HKQuantityType, _ window: DateInterval,
                       _ option: HKStatisticsOptions, _ unit: HKUnit) async throws -> Double? {
        let predicate = HKQuery.predicateForSamples(withStart: window.start, end: window.end,
                                                    options: .strictStartDate)
        let query = HKStatisticsQueryDescriptor(predicate: .quantitySample(type: type, predicate: predicate),
                                                options: option)
        do {
            let result = try await query.result(for: store)
            let quantity = option == .cumulativeSum ? result?.sumQuantity() : result?.averageQuantity()
            return quantity?.doubleValue(for: unit)
        } catch let error as HKError where error.code == .errorNoData {
            return nil
        }
    }
}

final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

extension Report {
    func upload(to url: URL, token: String) async throws {
        var request = URLRequest(url: url, timeoutInterval: 20)
        request.httpMethod = "POST"
        request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(self)
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        let session = URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let (_, response) = try await session.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 204 else { throw URLError(.badServerResponse) }
    }
}
