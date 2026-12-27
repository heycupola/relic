import Testing
@testable import RelicDesktopCore

@Suite("Commands for Terminal")
struct TerminalCommandTests {
    private func place(_ environment: String, _ folder: String? = nil, project: String = "prj_1") -> PlaceAddress {
        PlaceAddress(projectID: project, environment: environment, folder: folder)
    }

    @Test func aPlainNameIsAWord() {
        #expect(TerminalCommand.run(in: place("production")) == "relic run -p prj_1 -e production -- ")
        #expect(TerminalCommand.run(in: place("production", "api")) == "relic run -p prj_1 -e production -f api -- ")
        #expect(TerminalCommand.shell(in: place("production")) == "relic shell -p prj_1 -e production")
        #expect(TerminalCommand.shell(in: place("v1.2-rc_3", "_x")) == "relic shell -p prj_1 -e v1.2-rc_3 -f _x")
        let longest = String(repeating: "a", count: 128)
        #expect(TerminalCommand.shell(in: place(longest)) == "relic shell -p prj_1 -e \(longest)")
    }

    @Test func anyOtherNameIsQuoted() {
        let quoted = ["Production EU", "a=b", "-e", "--yes", ".env", "Über", "本番", "🚀 live", "a,b;c|d&e",
                      "$(x) `y` $HOME", "~", "a\"b", "*?[a]", "#1", "e\u{301}",
                      String(repeating: "a", count: 129), String(repeating: "a", count: 255)]
        for name in quoted {
            #expect(TerminalCommand.run(in: place(name)) == "relic run -p prj_1 --environment='\(name)' -- ", "\(name)")
            #expect(TerminalCommand.shell(in: place("dev", name))
                == "relic shell -p prj_1 -e dev --folder='\(name)'", "\(name)")
        }
        #expect(TerminalCommand.shell(in: place("Production EU", "Web app"))
            == "relic shell -p prj_1 --environment='Production EU' --folder='Web app'")
    }

    @Test func aNameThatIsNotPlainTextHasNoCommand() {
        let refused = ["", "it's", "a\\b", "!!", "prod!", "a\tb", "a\nb", "a\u{0}b", "a\u{7F}b", "a\u{85}b",
                       "a\u{202E}b", "a\u{200D}b", "a\u{200B}b", "a\u{A0}b", "a\u{2028}b", "a\u{2029}b", "a\u{3000}b",
                       "a\u{E000}b", "a\u{378}b", "👩\u{200D}🚀", " a", "a ", " ",
                       String(repeating: "a", count: 256), String(repeating: "é", count: 128)]
        for name in refused {
            #expect(TerminalCommand.run(in: place(name)) == nil, "\(name.debugDescription)")
            #expect(TerminalCommand.shell(in: place(name)) == nil, "\(name.debugDescription)")
            #expect(TerminalCommand.run(in: place("dev", name)) == nil, "\(name.debugDescription)")
            #expect(TerminalCommand.shell(in: place("dev", name)) == nil, "\(name.debugDescription)")
        }
    }

    @Test func theProjectIsAnIDThatIsNoOption() {
        for bad in ["", "-prj", "--yes", "a b", "a;b", "$(x)", "a\nb", String(repeating: "a", count: 129)] {
            #expect(TerminalCommand.run(in: place("dev", project: bad)) == nil)
            #expect(TerminalCommand.shell(in: place("dev", project: bad)) == nil)
        }
    }

    @Test func connectTakesTheIDsOfTheCLI() {
        let id = "30d5c4da-2d7c-4d33-9b20-55804b81d034"
        #expect(TerminalCommand.connect(toItem: id) == "relic connect \(id)")
        for bad in ["", id.uppercased(), String(id.dropLast()), id + "0", id + "\n", "itm_1",
                    "30d5c4da-2d7c-1d33-9b20-55804b81d034", "30d5c4da-2d7c-4d33-7b20-55804b81d034",
                    "30d5c4da-2d7c-4d33-cb20-55804b81d034", "30d5c4dag2d7c-4d33-9b20-55804b81d034",
                    "g0d5c4da-2d7c-4d33-9b20-55804b81d034", "30d5c4da2d7c4d339b2055804b81d034"] {
            #expect(TerminalCommand.connect(toItem: bad) == nil, "\(bad)")
        }
    }
}
