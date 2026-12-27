@testable import FnqKit
import Foundation

@MainActor func ruleChecks() async {
    let page = URL(string: "https://news.example/today")!
    func blocked(_ list: String, _ address: String, _ kind: Rule.Kind = .script, on: URL? = page) -> Bool { Matcher(Lists([list])).blocks(address, kind: kind, on: on) }

    await Checks.check("rules: hosts") {
        yes(blocked("||ads.example^", "https://ads.example/x.js"))
        yes(blocked("||ads.example^", "https://a.b.ads.example/x.js"))
        yes(!blocked("||ads.example^", "https://bads.example/x.js"))
        yes(!blocked("||ads.example^", "https://ads.example.org/x.js"))
        yes(!blocked("||ads.example^", "https://good.example/?ads.example/"))
        yes(blocked("||ads.example/track", "https://x.ads.example/track.js"))
        yes(blocked("||ads.example^$third-party", "https://ads.example/x.js"))
        yes(!blocked("||ads.example^$third-party", "https://ads.example/x.js", on: URL(string: "https://www.ads.example/")))
    }
    await Checks.check("rules: patterns") {
        yes(blocked("/banner/*/ad.", "https://x.example/banner/7/ad.js"))
        yes(!blocked("/banner/*/ad.", "https://x.example/banner/7/bad.js"))
        yes(blocked("&ad_id=", "https://x.example/?a=1&ad_id=2"))
        yes(blocked("/ads.js^", "https://x.example/ads.js")); yes(blocked("/ads.js^", "https://x.example/ads.js?x")); yes(!blocked("/ads.js^", "https://x.example/ads.json"))
        yes(blocked("|https://x.example/a|", "https://x.example/a")); yes(!blocked("|https://x.example/a|", "https://x.example/ab"))
        yes(blocked("/AdS.js", "https://x.example/ads.JS")); yes(!blocked("/AdS.js$match-case", "https://x.example/ads.js"))
    }
    await Checks.check("rules: kinds, pages and exceptions") {
        yes(blocked("/ad.$image", "https://x.example/ad.png", .image)); yes(!blocked("/ad.$image", "https://x.example/ad.js"))
        yes(!blocked("/ad.$~script", "https://x.example/ad.js")); yes(blocked("/ad.$~script", "https://x.example/ad.png", .image))
        yes(blocked("/ad.js$domain=news.example|b.example", "https://x.example/ad.js")); yes(!blocked("/ad.js$domain=b.example", "https://x.example/ad.js"))
        yes(!blocked("/ad.js$domain=~news.example", "https://x.example/ad.js"))
        yes(!blocked("||ads.example^\n@@||ads.example/good.js", "https://ads.example/good.js"))
        yes(blocked("||ads.example^\n@@||ads.example/good.js$domain=b.example", "https://ads.example/good.js"))
        yes(!blocked("||ads.example^\n@@||news.example^$document", "https://ads.example/x.js"))
    }
    await Checks.check("rules: what WebKit cannot do is left out") {
        let lists = Lists(["! a comment\n[Adblock Plus 2.0]\n/ad[0-9]+/\n||a.example^$csp=script-src\n||a.example^$popup\n||a.example^$rewrite=abp-resource:blank-js\n||a.example^$unknown\n||a.example^$domain=b.example|~c.b.example\n||пример.рф^\n*$image\nb.example#?#div:-abp-has(a)\nb.example#$#abort x\n##div:has-text(ad)\nb.*##.ad"])
        same(lists.blocks, []); same(lists.hidings, []); same(lists.left, 12)
    }
    await Checks.check("rules: hiding") {
        let lists = Lists(["##.ad\n##.banner\na.example,b.example##.box\n~c.example##.side\na.example#@#.box\n#@#.banner\nc.example#@#.ad\n@@||d.example^$generichide\n@@||e.example^$elemhide"])
        let rules = try JSONSerialization.jsonObject(with: Data(lists.hiding.utf8)) as! [[String: [String: Any]]]
        let short = rules.map { "\($0["action"]!["selector"] ?? "-") \($0["trigger"]!["if-domain"] ?? "") \($0["trigger"]!["unless-domain"] ?? "")".filter { !$0.isWhitespace } }
        same(short, [#".ad(*c.example)"#, #".side(*c.example)"#, "-(*d.example)", ".box(*b.example)", "-(*e.example)"].map { $0.replacingOccurrences(of: "(", with: "(\"").replacingOccurrences(of: ")", with: "\")") })
    }
}
