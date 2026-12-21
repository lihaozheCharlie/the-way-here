import Foundation

/// Which wiki pages are recent letters, by the rule the desktop indexes them with
/// (`packages/wiki-core/src/page-paths.ts`, then `buildLetters` drops the overview): Markdown inside
/// the wiki's "12 " section, minus the page that only lists the letters.
public enum Letters {
    public static let section = "12 "
    public static let overview = "总览"
    /// Whether a page, named relative to the wiki, is a letter.
    public static func isLetter(_ wikiRelative: String) -> Bool {
        let parts = wikiRelative.split(separator: "/")
        guard parts.count >= 2, parts[0].hasPrefix(section), !parts.contains { $0.hasPrefix(".") }, wikiRelative.lowercased().hasSuffix(".md"), !wikiRelative.contains(overview) else { return false }
        return true
    }
    /// The day a letter's name leads with, `yyyy-MM-dd`, as the build names them: `YYYY-MM-DD 标题.md`.
    public static func day(in filename: String) -> String? {
        let stem = (filename as NSString).deletingPathExtension
        return stem.range(of: "^\\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\\d|3[01])(?: |$)", options: .regularExpression).map { String(stem[$0]).prefix(10).description }
    }
    /// The name after its date.
    public static func name(_ filename: String) -> String {
        let stem = (filename as NSString).deletingPathExtension
        guard day(in: filename) != nil else { return stem }
        let rest = stem.dropFirst(10).trimmingCharacters(in: .whitespaces)
        return rest.isEmpty ? stem : rest
    }
}

/// A recent letter the Mac wrote into the wiki. The phone lists and reads them; it never writes one.
public struct LetterSummary: Identifiable, Equatable, Sendable {
    public var id: String { path }
    /// Relative to the content folder.
    public var path: String
    /// The day the letter is about, `yyyy-MM-dd` from its name. A name without a date takes the day the file changed.
    public var day: String
    public var modifiedAt: Date
    /// False while iCloud still holds the only copy; opening it downloads the letter.
    public var downloaded: Bool
    /// The first-level heading once the file is on this device; until then, the name after its date.
    public var title: String
    /// The first sentence of the letter, for telling them apart in a list. Nil until the file is on this device.
    public var excerpt: String?
    public var filename: String { (path as NSString).lastPathComponent }
    public var year: String { String(day.prefix(4)) }
    public init(path: String, day: String, modifiedAt: Date, downloaded: Bool, title: String, excerpt: String? = nil) { self.path = path; self.day = day; self.modifiedAt = modifiedAt; self.downloaded = downloaded; self.title = title; self.excerpt = excerpt }
}

/// One letter as it is read: the heading, then the prose in blocks. Links to other wiki pages read
/// as their words, since those pages are not on this phone.
public struct LetterDocument: Equatable, Sendable {
    public enum Block: Equatable, Sendable {
        case heading(Int, String), paragraph(String), bullets([String]), quote(String)
    }
    /// The front matter's `key: value` lines, such as `Start`, `end` and `lens_name`.
    public var properties: [String: String]
    /// The first-level heading, or `fallbackTitle` when the letter has none.
    public var title: String
    public var blocks: [Block]

    public init(markdown: String, named fallbackTitle: String) {
        let lines = markdown.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        properties = [:]
        var body = lines[...]
        if lines.first == "---", let end = lines.dropFirst().firstIndex(where: { $0 == "---" || $0 == "..." }) {
            properties = lines[1..<end].reduce(into: [:]) { result, line in
                let pair = line.split(separator: ":", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
                guard pair.count == 2, !pair[0].hasPrefix("-"), !pair[1].isEmpty else { return }
                result[pair[0]] = pair[1].trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
            }
            body = lines[(end + 1)...]
        }
        title = fallbackTitle
        blocks = []
        var open: Block?
        func close() { if let block = open { blocks.append(block) }; open = nil }
        for line in body {
            let text = line.trimmingCharacters(in: .whitespaces)
            if text.isEmpty || text.hasPrefix("```") { close(); continue }
            let marks = text.prefix(while: { $0 == "#" }).count
            if marks > 0, marks <= 6, text.hasPrefix(String(repeating: "#", count: marks) + " ") {
                close()
                let words = Self.words(text.dropFirst(marks + 1).replacingOccurrences(of: "\\s*#+$", with: "", options: .regularExpression))
                if marks == 1, title == fallbackTitle { title = words } else { blocks.append(.heading(marks, words)) }
            } else if text.hasPrefix(">") {
                let quoted = text.drop(while: { $0 == ">" }).trimmingCharacters(in: .whitespaces)
                if case .quote(let sofar)? = open { open = .quote(sofar + "\n" + quoted) } else { close(); open = .quote(quoted) }
            } else if text.count >= 3, text.allSatisfy("-*_".contains) {
                close()
            } else if text.range(of: "^[-*+] ", options: .regularExpression) != nil, !line.hasPrefix(" ") {
                if case .bullets(var items)? = open { items.append(String(text.dropFirst(2))); open = .bullets(items) } else { close(); open = .bullets([String(text.dropFirst(2))]) }
            } else if case .bullets(var items)? = open, line.hasPrefix(" ") || line.hasPrefix("\t") {
                items[items.count - 1] += "\n" + text; open = .bullets(items)
            } else if case .paragraph(let sofar)? = open {
                open = .paragraph(sofar + "\n" + text)
            } else {
                close(); open = .paragraph(text)
            }
        }
        close()
        blocks = blocks.map { block in
            switch block {
            case .heading(let level, let text): return .heading(level, Self.words(text))
            case .paragraph(let text): return .paragraph(Self.words(text))
            case .bullets(let items): return .bullets(items.map(Self.words))
            case .quote(let text): return .quote(Self.words(text))
            }
        }
    }

    /// `[[page|words]]` and `[[page]]` as the words they show.
    public static func words(_ text: String) -> String {
        var result = "", remainder = text[...]
        while let open = remainder.range(of: "[["), let close = remainder[open.upperBound...].range(of: "]]") {
            let parts = remainder[open.upperBound..<close.lowerBound].split(separator: "|", maxSplits: 1, omittingEmptySubsequences: false)
            let shown = parts.count == 2 ? parts[1] : parts[0].split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false)[0]
            result += String(remainder[..<open.lowerBound]) + shown.trimmingCharacters(in: .whitespaces)
            remainder = remainder[close.upperBound...]
        }
        return result + String(remainder)
    }

    /// The letter without its Markdown, for reading aloud.
    public var spokenText: String {
        ([title] + blocks.map { block in
            switch block {
            case .heading(_, let text), .paragraph(let text), .quote(let text): return text
            case .bullets(let items): return items.joined(separator: "\n")
            }
        }).map { $0.replacingOccurrences(of: "\\[([^\\]]+)\\]\\([^)]*\\)", with: "$1", options: .regularExpression).replacingOccurrences(of: "[*`]", with: "", options: .regularExpression) }
            .joined(separator: "\n\n")
    }
}
