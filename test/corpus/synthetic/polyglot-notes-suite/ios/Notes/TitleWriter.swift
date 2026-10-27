import SwiftUI
import FoundationModels

struct TitleWriter {
    let session = LanguageModelSession(instructions: "Write a title of at most six words for the note.")

    func title(for note: String) async throws -> String {
        let response = try await session.respond(to: note)
        return response.content
    }
}
