import HealthKit

struct HealthReader {
    private let store = HKHealthStore()
    private let steps = HKQuantityType(.stepCount)
    private let mass = HKQuantityType(.bodyMass)

    func read(count: Int, zone: TimeZone, endingOn: Date? = nil, authorize: Bool = true) async throws -> Report {
        guard HKHealthStore.isHealthDataAvailable() else { throw CocoaError(.featureUnsupported) }
        if authorize { try await store.requestAuthorization(toShare: [], read: [steps, mass]) }
        let captured = Int64(Date().timeIntervalSince1970 * 1000)
        var days = [Day]()
        for (date, window) in Report.windows(endingOn: endingOn ?? Date(), zone: zone, count: count) {
            let total = try await value(steps, window, .cumulativeSum, .count())
            let pounds = try await value(mass, window, .discreteAverage, .pound())
            if total != nil || pounds != nil {
                days.append(Day(date: date, steps: total.map { Int($0.rounded()) },
                                weight_lb: pounds.map { ($0 * 10).rounded() / 10 }))
            }
        }
        return Report(zone: zone.identifier, days: days, captured: captured)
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
