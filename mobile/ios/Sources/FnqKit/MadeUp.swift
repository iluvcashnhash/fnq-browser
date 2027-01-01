import Foundation

/// Made-up folders and cards for tests and pictures, put in the way the app itself does it. Never for a person's data.
public enum MadeUp {
    public static func fill(_ fnq: Fnq, home: (board: String, tasks: String) = ("Главная", "Дела")) async throws {
        func folder(_ name: String, _ sign: String, _ color: Tint, in parent: String? = nil) async throws -> Folder {
            let one = try await fnq.addFolder(name, in: parent)
            try await fnq.change(folder: one.id, name: name, color: color)
            try await fnq.setSign(sign, of: one)
            return one
        }
        let maths = try await folder("Математика", "📐", .purple), space = try await folder("Космос", "🪐", .blue)
        let trip = try await folder("Поездка", "🧳", .orange), food = try await folder("Рецепты", "🍲", .green)
        _ = try await folder("Алгебра", "🧮", .cyan, in: maths.id)
        for (title, url, to) in [
            ("Интеграл", "https://example.com/integral", maths), ("Ряд Тейлора", "https://example.com/taylor", maths),
            ("Туманность Ориона", "https://example.org/orion", space), ("Поезда", "https://example.net/trains", trip), ("Карта", "https://example.net/map", trip),
        ] { try await fnq.addSite(Site(title: title, url: url), to: to.id) }
        try await fnq.addWindow("Окно с лекциями", [Site(title: "Лекция 1", url: "https://example.com/1"), Site(title: "Лекция 2", url: "https://example.com/2")], to: maths.id)
        for (title, url, to) in [
            ("Таблица производных", "https://example.com/table", maths), ("Задачник", "https://example.com/tasks", maths),
            ("Суп с лапшой", "https://example.net/soup", food), ("Хлеб без замеса", "https://example.net/bread", food), ("Снимки телескопа", "https://example.org/pictures", space),
        ] { try await fnq.addBookmark(Site(title: title, url: url), to: to.id) }
        _ = try await fnq.addBoard("Экзамен", in: maths.id)
        _ = try await fnq.addBoard("Идеи", in: nil)
        try await fnq.addCard(on: maths.id, title: "Площадь под кривой", source: Source(url: "https://example.com/integral", title: "Интеграл", quote: "Определённый интеграл равен площади между графиком и осью."))
        try await fnq.addCard(on: maths.id, title: "К экзамену", body: "- [ ] Ряды\n- [x] Пределы\n- [ ] **Замена** переменной")
        try await fnq.addCard(on: nil, title: "", body: "Спросить про билеты")
        // The tasks for today lie on a card of the home page.
        _ = try await fnq.tasks(names: home)
        guard let card = try await fnq.cards(on: "home").first(where: { $0.id == "home-tasks" }) else { return }
        _ = try await fnq.save(card, title: card.title, body: "- [ ] Дочитать главу о рядах\n- [ ] Купить билеты")
    }
}
