import SwiftUI

enum Theme {
    static let blue = Color(red: 10/255, green: 124/255, blue: 1)
    static let pale = Color(red: 234/255, green: 242/255, blue: 1)
    static let ink = Color(red: 15/255, green: 27/255, blue: 45/255)
    static let canvas = Color(red: 244/255, green: 247/255, blue: 251/255)
    static let orange = Color(red: 1, green: 122/255, blue: 69/255)
    static func serif(_ size: CGFloat) -> Font { .custom("Songti SC", size: size, relativeTo: .body) }
}
struct Paper<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View { VStack(alignment: .leading, spacing: 12) { content }.frame(maxWidth: .infinity, alignment: .leading).padding(16).background(.background, in: RoundedRectangle(cornerRadius: 22, style: .continuous)) }
}
/// The filled button, or with `prominent` off its pale second choice. One body keeps both the same shape.
struct ActionButtonStyle: ButtonStyle {
    var prominent = true
    func makeBody(configuration: Configuration) -> some View { ActionButtonBody(configuration: configuration, prominent: prominent) }
    private struct ActionButtonBody: View {
        @Environment(\.isEnabled) private var isEnabled
        let configuration: ButtonStyleConfiguration
        let prominent: Bool
        var body: some View {
            configuration.label.font(.body.weight(.semibold)).multilineTextAlignment(.center).padding(.horizontal, 16).padding(.vertical, 12).frame(maxWidth: .infinity, minHeight: 48).foregroundStyle(prominent ? .white : Theme.blue).background((prominent ? Theme.blue : Theme.pale).opacity(configuration.isPressed ? 0.75 : 1), in: RoundedRectangle(cornerRadius: 14, style: .continuous)).opacity(isEnabled ? 1 : 0.4)
        }
    }
}
struct PrimaryButton: ButtonStyle { func makeBody(configuration: Configuration) -> some View { ActionButtonStyle().makeBody(configuration: configuration) } }
struct SecondaryButton: ButtonStyle { func makeBody(configuration: Configuration) -> some View { ActionButtonStyle(prominent: false).makeBody(configuration: configuration) } }
struct EmptyMessage: View {
    var title: String; var detail: String; var symbol = "book.closed"
    var body: some View { ContentUnavailableView(LocalizedStringKey(title), systemImage: symbol, description: Text(LocalizedStringKey(detail))).padding(.vertical, 32) }
}
struct Screen<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View { ScrollView { VStack(alignment: .leading, spacing: 12) { content }.frame(maxWidth: .infinity, alignment: .leading).padding(16) }.scrollDismissesKeyboard(.interactively).background(Theme.canvas) }
}

/// Reserves space in the scroll container instead of covering the last rows.
struct BottomActionBar<Content: View>: View {
    var verticalPadding: CGFloat = 12
    @ViewBuilder var content: Content
    var body: some View {
        VStack(spacing: 12) { content }
            .frame(maxWidth: .infinity).padding(.horizontal, 16).padding(.vertical, verticalPadding)
            .background(.bar).overlay(alignment: .top) { Divider() }
    }
}
