package browser.fnq.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AddressTest {
    @Test fun `an address opens and words search`() {
        assertEquals(Go.Open("https://astronomy.example/a?b=1"), Address.of(" https://astronomy.example/a?b=1 "))
        assertEquals(Go.Open("https://яндекс.рф"), Address.of("яндекс.рф"))
        assertEquals(Go.Open("http://192.168.0.1:8080/x"), Address.of("192.168.0.1:8080/x"))
        assertEquals("https://www.google.com/search?q=%D1%8F%D0%BD%D0%B4%D0%B5%D0%BA%D1%81+%D0%BF%D0%BE%D0%B3%D0%BE%D0%B4%D0%B0", Address.of("яндекс погода").url)
        assertEquals(Go.Search("javascript:alert(1)"), Address.of("javascript:alert(1)"))
        assertEquals(Go.Search("3.14"), Address.of("3.14"))
    }
    @Test fun `other apps can open only the web`() {
        for (bad in listOf("javascript:1", "file:///data/data/browser.fnq.FnQ/files/key", "moz-extension://1/board.html", "about:config", "resource://android/assets/x", "intent://x#Intent;end",
            "content://x/y", "data:text/html,x", "view-source:https://a.example", "https://", "https:// a.example", "", null)) assertNull(bad, Address.fromOutside(bad))
        assertEquals("HTTPS://a.example/", Address.fromOutside(" HTTPS://a.example/ "))
    }
    @Test fun `the field shows the site and nothing that only looks like it`() {
        assertEquals("astronomy.example", Address.shown("https://www.astronomy.example/very/long?x=y"))
        assertEquals("evil.example", Address.shown("https://google.com@evil.example/"))
        assertEquals("evil.example", Address.shown("https://evil.example#@google.com/"))
        assertEquals("яндекс.рф", Address.shown("https://xn--d1acpjx3f.xn--p1ai/"))
        assertEquals("xn--pple-43d.com", Address.shown("https://xn--pple-43d.com/")) // a Cyrillic а
        assertEquals("xn--80ak6aa92e.com", Address.shown("https://xn--80ak6aa92e.com/")) // all letters Cyrillic, reads as apple
        assertEquals("[2001:db8::1]", Address.shown("http://[2001:db8::1]:80/"))
    }
    @Test fun `what other apps share`() {
        assertEquals(Shared.Page(Site("Лебедь", "https://astronomy.example/swan")), Shared.of("Лебедь", "https://astronomy.example/swan"))
        assertEquals(Shared.Page(Site("Лебедь", "https://astronomy.example/swan")), Shared.of(null, "Лебедь - https://astronomy.example/swan"))
        assertEquals(Shared.Page(Site("astronomy.example", "https://astronomy.example/")), Shared.of("", "https://astronomy.example/"))
        assertEquals(Shared.Words("Мысль\nс https://a.example/ внутри"), Shared.of(null, "Мысль\nс https://a.example/ внутри"))
        assertEquals(Shared.Words("Просто мысль"), Shared.of(null, " Просто мысль "))
        assertNull(Shared.of(" ", ""))
    }
    @Test fun `names of files cannot lead anywhere or pretend`() {
        fun name(said: String?, url: String = "https://a.example/files/%D0%BD%D0%B5%D0%B1%D0%BE.pdf?x=/1", ending: String? = "pdf") = FileName.of(said, url, ending)
        assertEquals("небо.pdf", name(null))
        assertEquals("звёзды.pdf", name("attachment; filename=\"x.pdf\"; filename*=UTF-8''%D0%B7%D0%B2%D1%91%D0%B7%D0%B4%D1%8B.pdf"))
        assertEquals("a b.pdf", name("attachment; filename=\"a b.pdf\""))
        assertEquals("passwd.pdf", name("attachment; filename=\"../../etc/passwd\""))
        assertEquals("passwd.pdf", name("attachment; filename*=UTF-8''..%2F..%2Fetc%2Fpasswd"))
        assertEquals("photofdp.exe", name("attachment; filename=\"photo\u202Efdp.exe\""))
        assertEquals("htaccess.pdf", name("attachment; filename=.htaccess"))
        assertEquals("download.pdf", name(null, "https://a.example"))
        assertEquals("download", name("attachment; filename=\"..\"", "blob:https://a.example/1", null))
        assertEquals(120, name("attachment; filename=\"${"x".repeat(500)}.tar\"").length)
    }
}
