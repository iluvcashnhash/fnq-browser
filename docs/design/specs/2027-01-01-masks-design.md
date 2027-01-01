# Masks and a way out for single tabs

Approved by the owner on 2027-01-01: masks as described here. The VPN part builds on them and waits for a choice of protocols.

## What for

Sites learn a lot without asking: time zone, languages, system, screen, processor, graphics card. Together this recognizes a person without any cookie. A **mask** is a believable set of other answers. A tab that wears one also has cookies of its own, because a sign-in would tell more than any time zone.

- A mask changes time zone, location, languages, platform, versions of system and browser, screen, cores, memory and graphics card **together**. A single odd answer is rarer than the truth, so the parts must fit each other.
- Ready masks, masks of one's own, and **random**: a new believable set each time, which stays the same while the tab is open.
- For one tab, for chosen sites, or for all sites. Some sites, such as banks, are always left out. Everything is off until somebody turns it on.

## What it is not

- It does not hide the IP address. fnq says so where a mask is chosen, and warns if address and time zone do not fit.
- A Mac cannot pass for a phone: touch, fonts and graphics tell. Masks of computers come first, those of phones later, with that warning.
- Helium's noise on canvas and audio stays as it is.
- fonts of the real system can still tell a Mac from Windows. This is said in the features, and is the first thing to do after stage one.

## Approaches

| Way | Why not, or why |
|---|---|
| Scripts of the extension in each page | Workers and the first request get the truth, and sites can see that functions were replaced. |
| `chrome.debugger` | The browser shows a bar on every tab, it comes too late for the first request, and DevTools take it away. |
| **The engine, by container** (chosen) | Helium has containers: tabs with a storage partition of their own. Chromium never lets two partitions share a renderer process and gives each its own network context. So one mask belongs to one process and one network, from the first byte, workers included. |

## How

**A mask is a container.** Its id is the id of the container. The engine keeps the masks in the pref `fnq.masks` (id → mask), so tabs that come back after a restart wear the same one. Random masks are temporary containers, and Helium erases their data when no tab uses them any more.

**From fnq to the engine.** `chrome.tabs.create({ url, fnqMask: "<json>" })`. Only fnq's own extension may pass it, every other one gets an error. The engine checks each field again and refuses the whole mask if one is wrong; it never opens the tab without it.

```json
{ "v": 1, "id": "m-3f2a…", "temporary": false, "name": "Berlin", "color": "#6b7cff",
  "timezone": "Europe/Berlin", "languages": ["de-DE", "de", "en-US", "en"],
  "os": "windows", "osVersion": "15.0.0", "chrome": 159,
  "screen": { "width": 1920, "height": 1080, "taskbar": 48 }, "cores": 8, "memory": 8,
  "gpu": { "vendor": "Google Inc. (Intel)", "renderer": "ANGLE (Intel, …)" },
  "location": { "latitude": 52.52, "longitude": 13.405, "accuracy": 40 },
  "proxy": null }
```

`location: null` means that a site which asks gets a refusal. `proxy` is for the VPN part; the engine carries it from the start.

**In the engine**

| Answer | Where |
|---|---|
| everything a page or worker can ask | a switch on the renderer process of the partition, `--fnq-mask=<base64>`, read once by blink |
| time zone | ICU's default in that process, before any script; changes of the real one are ignored |
| `User-Agent`, `Accept-Language` | `NetworkContextParams` of the partition, and the override for navigations |
| client hints (`Sec-CH-UA-*`) and `navigator.userAgentData` | one function builds both from the mask |
| location | the position given to `GeolocationServiceImpl`. The site still has to ask the person |
| proxy | a fixed `ProxyConfig` for that network context. If it does not answer, pages fail. They never go out directly |
| WebRTC | with a proxy, no UDP past it |

**Never masked:** fnq's own pages, pages of the browser, other extensions.

**In fnq:** `extension/lib/mask/` holds the data, makes random masks and checks them. A page "Masks" edits them, the menu of a tab and the panel open a tab with one.

## Errors

- A mask that the engine does not know (older FnQ, Helium): no switch and no menu, as with everything that is missing.
- A mask that was deleted while tabs wear it stays until they are closed.

## Tests

- Mask data: every ready and a thousand random masks are consistent (system, graphics card, screen, languages and time zone of one country).
- In the finished browser: a page, a frame, a dedicated, shared and service worker and the headers of the very first request all say the same. Two tabs with two masks at once differ. An ordinary tab beside them tells the truth.

## VPN for single tabs (not decided yet)

The proxy of the partition points to a small program of ours on this computer, which carries one tunnel. Two tabs with two masks use two tunnels. A tab without a mask uses the usual network.

- FnQ has no servers of its own. People bring an address of their own or that of a service they pay for.
- SOCKS5 and HTTPS proxies need no program at all: Chromium speaks them.
- WireGuard configurations (`.conf`) work with a program in Rust without rights of an administrator.
- Protocols that hide that they are a VPN (AmneziaWG, VLESS with Reality) are needed where WireGuard is blocked. Which one comes first is the owner's choice.
