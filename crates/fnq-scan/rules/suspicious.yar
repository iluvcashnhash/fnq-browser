// Patterns that deserve a warning but not an automatic quarantine.
rule Password_Stealer_Script
{
    meta:
        description = "FNQ.PASSWORD.STEALER.SCRIPT"
    strings:
        $ask = "with hidden answer" nocase wide ascii
        $target1 = "login.keychain" nocase wide ascii
        $target2 = "Login Data" wide ascii
        $target3 = "Local Extension Settings" wide ascii
        $target4 = "Cookies.binarycookies" wide ascii
        $target5 = /dscl .{0,40}-?authonly/ nocase
        $target6 = "wallet.dat" wide ascii
    condition:
        filesize < 20MB and $ask and 2 of ($target*)
}
