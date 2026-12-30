import Foundation

struct Day: Codable, Identifiable {
    let date: String
    let steps: Int?
    let weight_lb: Double?
    var id: String { date }
    var stepText: String { steps.map { String($0) } ?? "" }
    var weightText: String { weight_lb.map { String($0) } ?? "" }
}

struct Report: Encodable {
    let zone: String
    let days: [Day]
    var captured: Int64? = nil
    enum CodingKeys: String, CodingKey { case zone, days }

    var csv: String {
        (["date,steps,weight_lb"] + days.map { [$0.date, $0.stepText, $0.weightText].joined(separator: ",") })
            .joined(separator: "\r\n") + "\r\n"
    }

    static func windows(endingOn end: Date, zone: TimeZone, count: Int) -> [(String, DateInterval)] {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = calendar
        formatter.timeZone = zone
        formatter.dateFormat = "yyyy-MM-dd"
        let anchor = calendar.startOfDay(for: end)
        return (0..<count).compactMap { offset in
            guard let date = calendar.date(byAdding: .day, value: -offset, to: anchor),
                  let interval = calendar.dateInterval(of: .day, for: date) else { return nil }
            return (formatter.string(from: interval.start), interval)
        }
    }

    static func endpoint(_ origin: String) -> URL? {
        guard let parts = URLComponents(string: origin), parts.scheme == "https",
              let host = parts.host, !host.isEmpty, parts.user == nil, parts.password == nil,
              parts.query == nil, parts.fragment == nil, ["", "/"].contains(parts.path),
              !origin.contains("%"), !origin.contains("\\") else { return nil }
        return parts.url?.appending(path: "v1/days")
    }
}
