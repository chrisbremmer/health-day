import Foundation

let zone = TimeZone(identifier: "America/New_York")!
for (instant, hours, label) in [("2026-03-08T17:00:00Z", 23, "2026-03-08"),
                                ("2026-11-01T17:00:00Z", 25, "2026-11-01")] {
    let now = ISO8601DateFormatter().date(from: instant)!
    let windows = Report.windows(endingOn: now, zone: zone, count: 7)
    precondition(windows.count == 7 && windows[0].0 == label)
    precondition(windows[0].1.duration == Double(hours * 3600))
    precondition(windows[1].1.end == windows[0].1.start)
}
// A single instant can be a different report date across zones.
let leap = ISO8601DateFormatter().date(from: "2024-03-01T07:59:59Z")!
let pacific = TimeZone(identifier: "America/Los_Angeles")!
let historical = Report.windows(endingOn: leap, zone: pacific, count: 30)
precondition(historical.count == 30 && historical.first?.0 == "2024-02-29")
precondition(historical.last?.0 == "2024-01-31")
precondition(Report.windows(endingOn: leap, zone: zone, count: 1).first?.0 == "2024-03-01")
for (later, earlier) in zip(historical, historical.dropFirst()) {
    precondition(earlier.1.end == later.1.start)
}
for invalid in ["http://example.org", "https://user@example.org", "https://example.org?a=b",
                "https://example.org/test", "https://example.org#fragment", "https://"] {
    precondition(Report.endpoint(invalid) == nil)
}
precondition(Report.endpoint("https://example.org/")?.absoluteString == "https://example.org/v1/days")
let report = Report(zone: zone.identifier, days: [
    Day(date: "2026-03-08", steps: 0, weight_lb: nil),
    Day(date: "2026-03-07", steps: nil, weight_lb: 145.5)
])
precondition(report.csv == "date,steps,weight_lb\r\n2026-03-08,0,\r\n2026-03-07,,145.5\r\n")
let payload = try JSONEncoder().encode(report)
let json = try JSONSerialization.jsonObject(with: payload) as! [String: Any]
let days = json["days"] as! [[String: Any]]
precondition(days[0]["weight_lb"] == nil && days[1]["steps"] == nil)
if CommandLine.arguments.contains("--json") {
    FileHandle.standardOutput.write(payload)
} else {
    print(report.csv, terminator: "")
}
