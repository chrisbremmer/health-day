import Foundation

// This standalone executable can only target the ephemeral loopback test server.
@main
struct Transfer {
    static func main() async {
        let port = Int(CommandLine.arguments[1])!
        let url = URL(string: "http://127.0.0.1:\(port)/v1/days")!
        let report = Report(zone: "America/New_York", days: [
            Day(date: "2026-03-08", steps: 0, weight_lb: nil)
        ], captured: 1772971200000)
        do { try await report.upload(to: url, token: String(repeating: "a", count: 64)) }
        catch { exit(1) }
    }
}
