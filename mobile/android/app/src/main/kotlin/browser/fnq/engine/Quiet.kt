package browser.fnq.engine

/**
 * What the engine would otherwise do on its own: ask Mozilla for lists, updates and the country, look whether the network works,
 * open connections in advance. fnq speaks only to sites that the person opens. A test in the emulator watches over this.
 */
internal object Quiet {
    val prefs: Map<String, Any> = mapOf(
        // Reports and measuring
        "datareporting.policy.dataSubmissionEnabled" to false,
        "datareporting.healthreport.uploadEnabled" to false,
        "toolkit.telemetry.enabled" to false,
        "toolkit.telemetry.unified" to false,
        "toolkit.telemetry.server" to "",
        "toolkit.telemetry.dap_enabled" to false,
        "toolkit.telemetry.dap.helper.url" to "",
        "toolkit.telemetry.dap.leader.url" to "",
        "dom.private-attribution.submission.enabled" to false,
        "browser.contentblocking.database.enabled" to false,
        // Country, lists and updates from Mozilla and Google
        "browser.region.update.enabled" to false,
        "browser.region.network.url" to "",
        "services.settings.server" to "data:,#remote-settings-dummy/v1",
        "services.settings.poll_interval" to 2_000_000,
        "security.remote_settings.crlite_filters.enabled" to false,
        "security.remote_settings.intermediates.enabled" to false,
        "browser.safebrowsing.update.enabled" to false,
        "browser.safebrowsing.provider.mozilla.updateURL" to "",
        "browser.safebrowsing.provider.mozilla.gethashURL" to "",
        "extensions.blocklist.enabled" to false,
        "extensions.update.enabled" to false,
        "extensions.getAddons.cache.enabled" to false,
        "extensions.systemAddon.update.enabled" to false,
        "extensions.systemAddon.update.url" to "",
        "media.gmp-manager.url" to "",
        "browser.ml.enable" to false,
        "browser.translations.enable" to false,
        // Asking a certificate's maker would tell it which site is open
        "security.OCSP.enabled" to 0,
        // Is there a network?
        "network.captive-portal-service.enabled" to false,
        "network.connectivity-service.enabled" to false,
        "captivedetect.canonicalURL" to "",
        // Nothing is loaded before the person asks for it
        "network.dns.disablePrefetch" to true,
        "network.prefetch-next" to false,
        "network.predictor.enabled" to false,
        "network.http.speculative-parallel-limit" to 0,
        "network.early-hints.preconnect.max_connections" to 0,
        // Messages from sites would need a lasting connection to Mozilla
        "dom.push.enabled" to false,
        "dom.push.connection.enabled" to false,
        "dom.push.serverURL" to "",
        "dom.webnotifications.enabled" to false,
        // Safer than the engine's defaults
        "dom.security.https_first" to true,
        "dom.security.https_first_pbm" to true,
        "privacy.fingerprintingProtection" to true,
        "media.peerconnection.ice.default_address_only" to true,
    )

    /** Marks in links that tell a site where a person came from. The engine's own list would come from Mozilla. */
    val marks = arrayOf(
        "fbclid", "gclid", "gclsrc", "gbraid", "wbraid", "dclid", "msclkid", "yclid", "ysclid", "ymclid", "twclid", "ttclid", "igshid", "igsh", "mc_eid", "mkt_tok",
        "_openstat", "oly_anon_id", "oly_enc_id", "vero_id", "_hsenc", "__hssc", "__hstc", "__hsfp", "hsCtaTracking", "wickedid", "s_cid", "ml_subscriber", "ml_subscriber_hash",
    )

    /** The engine reads its settings from a file of this kind before it starts. */
    fun file(more: Map<String, Any>) = buildString {
        append("env:\n  MOZ_REMOTE_SETTINGS_DEVTOOLS: \"1\"\n  MOZ_CRASHREPORTER_DISABLE: \"1\"\nprefs:\n")
        for ((name, value) in prefs + more) append("  $name: ").append(if (value is String) "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\"" else value.toString()).append('\n')
    }
}
