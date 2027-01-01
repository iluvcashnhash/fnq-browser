package browser.fnq

/** Made-up sites. The article is the one of the mockup. */
object Sites {
    private fun html(body: String, style: String = "", title: String = "") =
        "<!doctype html><html lang=ru><meta charset=utf-8><meta name=viewport content='width=device-width'><title>$title</title><style>$style</style>$body</html>"

    const val QUOTE = "Денеб, самая яркая звезда Лебедя, светит примерно в двести тысяч раз сильнее Солнца."
    const val SWAN = "Почему Лебедь летит вдоль Млечного Пути"
    /** So many pictures of a well-known advertiser the article asks for. */
    const val ADS = 14

    /** A page tells where one of its parts is, so that the finger of the test can find it. With large letters it has to be scrolled there first. On a slow computer the page can be there before it has got its size, so it tells again then. */
    private fun tell(id: String) = "<script>for(const when of ['load','resize'])addEventListener(when,()=>{const e=document.getElementById('$id'),d=devicePixelRatio;const b=e.getBoundingClientRect();if(b.bottom>innerHeight||b.top<0)e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();fetch('/where?x='+Math.round((r.x+r.width/3)*d)+'&y='+Math.round((r.y+12)*d))})</script>"
    fun where(host: String): Pair<Int, Int> {
        fun said() = TestWeb.to(host).mapNotNull { Regex("^/where\\?x=(\\d+)&y=(\\d+)$").find(it.path) }.lastOrNull()
        Phone.until("the page $host has told where its parts are") { said() != null }
        Thread.sleep(500)
        return said()!!.destructured.let { (x, y) -> x.toInt() to y.toInt() }
    }

    fun open() {
        TestWeb.page("astronomy.example/swan") {
            html(
                "<small>Астрономия, 6 минут</small><h2>$SWAN</h2><p>Летом это созвездие стоит высоко, и его длинная ось почти совпадает с полосой нашей галактики.</p><p id=q>$QUOTE</p>" +
                    "<p class=far>Поэтому мы видим его так же ясно, как звёзды в сотню раз ближе.</p>" + (1..ADS).joinToString("") { "<img hidden src='http://ad.doubleclick.net/pixel/$it.gif'>" } + tell("q"),
                "body{margin:0;background:#f6f3ec;color:#23211d;padding:26px 22px;font:18px/1.55 Georgia,serif}h2{font-size:29px;line-height:1.18;margin:8px 0 14px}small{font:13px sans-serif;color:#7d766a}p{margin:0 0 14px}#q{user-select:all}.far{margin-top:78px}", SWAN,
            )
        }
        for ((host, title, color) in listOf(
            Triple("sky.example", "Карта неба", "#0a1b3d"), Triple("mars.example", "Погода на Марсе", "#b5532d"), Triple("messier.example", "Каталог Мессье", "#e9edf4"), Triple("tubes.example", "Телескопы", "#2a3146"),
        )) TestWeb.page("$host/") { html("<h1 style='color:gray;font:30px sans-serif;padding:20px'>$title</h1>", "body{background:$color}", title) }
        TestWeb.answer("day.example/file") { TestWeb.Answer("снимок дня".toByteArray(), "application/octet-stream", listOf("Content-Disposition: attachment; filename*=UTF-8''%D0%9D%D0%B5%D0%B1%D0%BE.bin")) }
    }
}
