/// An address in a sheet's field.
enum TypedEmail {
    /// All that the app checks itself. Whether the address has an account is the CLI's to say.
    static func isPlausible(_ typed: String) -> Bool {
        let parts = typed.split(separator: "@", omittingEmptySubsequences: false)
        return parts.count == 2 && !parts[0].isEmpty && parts[1].contains(".") && typed.count <= 254
            && !typed.contains(where: \.isWhitespace)
    }
}
