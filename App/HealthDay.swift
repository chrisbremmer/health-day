import SwiftUI
import UniformTypeIdentifiers

@main
struct HealthDay: App {
    @UIApplicationDelegateAdaptor(Launch.self) var launch
    var body: some Scene { WindowGroup { Dashboard() } }
}

struct CSV: FileDocument {
    static let readableContentTypes = [UTType.commaSeparatedText]
    let data: Data
    init(_ text: String) { data = Data(text.utf8) }
    init(configuration: ReadConfiguration) throws { throw CocoaError(.fileReadUnsupportedScheme) }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: data)
    }
}

struct Dashboard: View {
    @Environment(\.scenePhase) private var phase
    @ObservedObject private var sync = Sync.shared
    @State private var automatic = false
    @State private var count = 7
    @State private var throughToday = true
    @State private var endDate = Date()
    @AppStorage("dayZone") private var zone = TimeZone.current.identifier
    @State private var report: Report?
    @State private var status = ""
    @State private var busy = false
    @State private var exporting = false
    @State private var origin = ""
    @State private var token = ""
    @State private var confirming = false
    @State private var online = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Label("Steps and average weight", systemImage: "figure.walk")
                        .font(.headline).foregroundStyle(.teal)
                    Text("Read only. Export a CSV or choose a server for manual or automatic uploads.")
                        .foregroundStyle(.secondary)
                    Picker("Time zone", selection: $zone) {
                        ForEach(TimeZone.knownTimeZoneIdentifiers, id: \.self) { Text($0) }
                    }
                    Toggle("End today", isOn: $throughToday)
                    if !throughToday {
                        DatePicker("End date", selection: $endDate, in: ...Date(), displayedComponents: .date)
                            .environment(\.timeZone, TimeZone(identifier: zone) ?? .current)
                            .environment(\.calendar, Calendar(identifier: .gregorian))
                    }
                    Picker("Days to include", selection: $count) {
                        ForEach([1, 7, 14, 30], id: \.self) { Text(String($0)) }
                    }
                    Button { refresh() } label: {
                        Label("Read Apple Health", systemImage: "heart.text.square")
                    }
                    if busy { ProgressView() }
                    if !status.isEmpty { Text(status).font(.callout) }
                }
                if sync.enabled || !sync.message.isEmpty {
                    Section("Automatic sync") {
                        if sync.enabled {
                            Text(sync.destination)
                            if let last = sync.last { Text("Last upload " + last.formatted()) }
                            else { Text("No confirmed uploads") }
                            if sync.running { ProgressView() }
                            Button("Sync now") { sync.request() }.disabled(sync.running)
                            Button("Stop and forget server", role: .destructive) { sync.stop() }
                        }
                        if !sync.deliveryWarning.isEmpty { Text(sync.deliveryWarning) }
                        Text(sync.message)
                    }
                }
                if let report {
                    Section {
                        ForEach(report.days) { day in
                            HStack {
                                Text(day.date)
                                Spacer()
                                Text(day.steps == nil ? "—" : day.stepText)
                                Text(day.weight_lb == nil ? "—" : day.weightText)
                                    .frame(minWidth: 65, alignment: .trailing)
                            }.monospacedDigit().font(.subheadline)
                        }
                    } header: {
                        HStack { Text("Date"); Spacer(); Text("Steps"); Text("lb").frame(width: 65, alignment: .trailing) }
                    } footer: {
                        Text("Today is partial. A dash means no visible reading. Days with neither reading are skipped.")
                    }
                    Section {
                        Button("Save CSV…", systemImage: "square.and.arrow.up") { exporting = true }
                        Toggle("Send to my server", isOn: $online)
                        if online {
                            TextField("https://example.org", text: $origin)
                                .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                            SecureField("Upload token", text: $token)
                                .textInputAutocapitalization(.never).autocorrectionDisabled()
                            Button("Review upload…") { automatic = false; confirming = true }
                                .disabled(!validDestination)
                            if !sync.enabled {
                                Button("Set up automatic sync…") { automatic = true; confirming = true }
                                    .disabled(!validDestination)
                            }
                        }
                    } footer: {
                        Text(online ? "Enter an HTTPS origin and 64 lowercase hex characters. Only automatic sync saves credentials to this device." : "CSV files are unencrypted. Choose a private location.")
                    }
                }
            }
            .disabled(busy)
            .navigationTitle("Health Day")
            .toolbar { Button("Clear") { clear() }.disabled(busy) }
            .onChange(of: phase, initial: true) {
                if phase == .active { sync.request() }
                if phase == .background {
                    confirming = false
                    token = ""
                }
            }
            .onChange(of: throughToday) { clear() }
            .onChange(of: endDate) { clear() }
            .onChange(of: count) { clear() }
            .onChange(of: zone) {
                throughToday = true
                endDate = Date()
                clear()
            }
            .onChange(of: online) { if !online { token = ""; origin = "" } }
            .fileExporter(isPresented: $exporting, document: CSV(report?.csv ?? ""),
                          contentType: .commaSeparatedText, defaultFilename: "daily-summary.csv") {
                status = (try? $0.get()) == nil ? "No file saved." : "CSV saved."
            }
            .alert(automatic ? "Enable automatic sync?" : "Send \(report?.days.count ?? 0) days to \(origin)?", isPresented: $confirming) {
                Button("Cancel", role: .cancel) {}
                Button(automatic ? "Enable" : "Send") {
                    guard validDestination else { return }
                    if automatic, let report {
                        sync.enable(origin: origin, token: token, zone: report.zone)
                        online = false
                    } else { send() }
                }
            } message: { Text(automatic ? "Upload the latest 14 days through today, regardless of preview dates. Send steps and average weight to \(origin) in \(zone) on Health updates and app open. The token stays in this iPhone’s Keychain. Clear only clears the preview. Use Stop to end sync." : "The server will receive dates, time zone, visible steps and weight, and your token. Only use a server you trust.") }
        }
        .privacySensitive()
        .overlay { if phase != .active { Color(uiColor: .systemBackground).ignoresSafeArea() } }
    }

    private var validDestination: Bool {
        Report.endpoint(origin) != nil && token.count == 64 && token.allSatisfy { "abcdef0123456789".contains($0) }
    }

    private func clear() {
        report = nil
        online = false
        token = ""
        origin = ""
        status = ""
    }

    private func refresh() {
        clear()
        busy = true
        Task {
            defer { busy = false }
            do {
                guard let tz = TimeZone(identifier: zone) else { status = "Choose a time zone."; return }
                let result = try await HealthReader().read(count: count, zone: tz,
                                                           endingOn: throughToday ? nil : endDate)
                if result.days.isEmpty { status = "No visible readings. Check Health access or try more days." }
                else { report = result }
            } catch { status = "Read failed. Check Health access and retry while unlocked." }
        }
    }

    private func send() {
        guard let report, let url = Report.endpoint(origin) else { return }
        busy = true
        Task {
            defer { busy = false; token = "" }
            do {
                try await report.upload(to: url, token: token)
                status = "Server accepted \(report.days.count) days."
            } catch { status = "Upload unconfirmed. Check the server and token before retrying." }
        }
    }
}
