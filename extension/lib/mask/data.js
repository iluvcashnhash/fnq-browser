/**
 * What masks are made of. Only things that really occur together stand in one line, because one odd answer
 * tells more about a person than the truth. Without the browser's own interfaces, so that tests can read it.
 */

/** Cities with the languages that browsers there usually name. `name` is English and Russian. */
export const PLACES = [
  { id: "berlin", country: "DE", name: ["Berlin", "Берлин"], timezone: "Europe/Berlin", latitude: 52.52, longitude: 13.405, languages: ["de-DE", "de", "en-US", "en"] },
  { id: "munich", country: "DE", name: ["Munich", "Мюнхен"], timezone: "Europe/Berlin", latitude: 48.137, longitude: 11.575, languages: ["de-DE", "de", "en-US", "en"] },
  { id: "amsterdam", country: "NL", name: ["Amsterdam", "Амстердам"], timezone: "Europe/Amsterdam", latitude: 52.373, longitude: 4.892, languages: ["nl-NL", "nl", "en-US", "en"] },
  { id: "paris", country: "FR", name: ["Paris", "Париж"], timezone: "Europe/Paris", latitude: 48.857, longitude: 2.352, languages: ["fr-FR", "fr", "en-US", "en"] },
  { id: "london", country: "GB", name: ["London", "Лондон"], timezone: "Europe/London", latitude: 51.507, longitude: -0.128, languages: ["en-GB", "en-US", "en"] },
  { id: "madrid", country: "ES", name: ["Madrid", "Мадрид"], timezone: "Europe/Madrid", latitude: 40.417, longitude: -3.704, languages: ["es-ES", "es", "en"] },
  { id: "milan", country: "IT", name: ["Milan", "Милан"], timezone: "Europe/Rome", latitude: 45.464, longitude: 9.19, languages: ["it-IT", "it", "en-US", "en"] },
  { id: "warsaw", country: "PL", name: ["Warsaw", "Варшава"], timezone: "Europe/Warsaw", latitude: 52.23, longitude: 21.012, languages: ["pl-PL", "pl", "en-US", "en"] },
  { id: "stockholm", country: "SE", name: ["Stockholm", "Стокгольм"], timezone: "Europe/Stockholm", latitude: 59.329, longitude: 18.069, languages: ["sv-SE", "sv", "en-US", "en"] },
  { id: "helsinki", country: "FI", name: ["Helsinki", "Хельсинки"], timezone: "Europe/Helsinki", latitude: 60.17, longitude: 24.938, languages: ["fi-FI", "fi", "en-US", "en"] },
  { id: "istanbul", country: "TR", name: ["Istanbul", "Стамбул"], timezone: "Europe/Istanbul", latitude: 41.008, longitude: 28.978, languages: ["tr-TR", "tr", "en-US", "en"] },
  { id: "moscow", country: "RU", name: ["Moscow", "Москва"], timezone: "Europe/Moscow", latitude: 55.756, longitude: 37.617, languages: ["ru-RU", "ru", "en-US", "en"] },
  { id: "almaty", country: "KZ", name: ["Almaty", "Алматы"], timezone: "Asia/Almaty", latitude: 43.238, longitude: 76.945, languages: ["ru-RU", "ru", "en-US", "en"] },
  { id: "new-york", country: "US", name: ["New York", "Нью-Йорк"], timezone: "America/New_York", latitude: 40.713, longitude: -74.006, languages: ["en-US", "en"] },
  { id: "chicago", country: "US", name: ["Chicago", "Чикаго"], timezone: "America/Chicago", latitude: 41.878, longitude: -87.63, languages: ["en-US", "en"] },
  { id: "los-angeles", country: "US", name: ["Los Angeles", "Лос-Анджелес"], timezone: "America/Los_Angeles", latitude: 34.052, longitude: -118.244, languages: ["en-US", "en"] },
  { id: "toronto", country: "CA", name: ["Toronto", "Торонто"], timezone: "America/Toronto", latitude: 43.653, longitude: -79.383, languages: ["en-CA", "en-US", "en"] },
  { id: "sao-paulo", country: "BR", name: ["São Paulo", "Сан-Паулу"], timezone: "America/Sao_Paulo", latitude: -23.551, longitude: -46.633, languages: ["pt-BR", "pt", "en-US", "en"] },
  { id: "tokyo", country: "JP", name: ["Tokyo", "Токио"], timezone: "Asia/Tokyo", latitude: 35.677, longitude: 139.65, languages: ["ja", "en-US", "en"] },
  { id: "singapore", country: "SG", name: ["Singapore", "Сингапур"], timezone: "Asia/Singapore", latitude: 1.352, longitude: 103.82, languages: ["en-SG", "en-US", "en"] },
  { id: "sydney", country: "AU", name: ["Sydney", "Сидней"], timezone: "Australia/Sydney", latitude: -33.869, longitude: 151.209, languages: ["en-AU", "en-US", "en"] },
];

const d3d = (maker, card) => ({ vendor: `Google Inc. (${maker})`, renderer: `ANGLE (${maker}, ${card} Direct3D11 vs_5_0 ps_5_0, D3D11)` });
const metal = (chip) => ({ vendor: "Google Inc. (Apple)", renderer: `ANGLE (Apple, ANGLE Metal Renderer: ${chip}, Unspecified Version)` });
const mesa = (maker, card) => ({ vendor: `Google Inc. (${maker})`, renderer: `ANGLE (${maker}, ${card}, OpenGL 4.6)` });

/** The screens count in the points that a page sees. `dpr` is how many pixels make one, and a page sees that on its own pictures. */
const WINDOWS = [[1920, 1080, 1], [2560, 1440, 1], [1536, 864, 1.25], [1920, 1080, 2], [1440, 900, 2], [1500, 1000, 2], [1920, 1200, 2]];
const LINUX = [[1920, 1080, 1], [2560, 1440, 1], [1920, 1200, 1], [1920, 1080, 2], [1440, 900, 2]];
const WINDOWS_11 = ["15.0.0", "19.0.0"], MACOS = ["15.6.1", "15.7.2", "26.1.0", "26.2.0"];

/** `often` is how many of a hundred people or so have such a computer. Exact numbers do not matter, rare things do. */
export const MACHINES = [
  { os: "windows", often: 16, gpu: d3d("Intel", "Intel(R) Iris(R) Xe Graphics (0x00009A49)"), cores: [8], memory: [8, 16], versions: WINDOWS_11, screens: WINDOWS, taskbar: 48 },
  { os: "windows", often: 14, gpu: d3d("Intel", "Intel(R) UHD Graphics 630 (0x00003E9B)"), cores: [8, 12], memory: [8, 16], versions: [...WINDOWS_11, "10.0.0"], screens: WINDOWS, taskbar: 48 },
  { os: "windows", often: 12, gpu: d3d("NVIDIA", "NVIDIA GeForce RTX 3060 (0x00002503)"), cores: [12, 16], memory: [16, 32], versions: WINDOWS_11, screens: WINDOWS, taskbar: 48 },
  { os: "windows", often: 8, gpu: d3d("NVIDIA", "NVIDIA GeForce GTX 1650 (0x00001F82)"), cores: [8, 12], memory: [8, 16], versions: [...WINDOWS_11, "10.0.0"], screens: WINDOWS, taskbar: 48 },
  { os: "windows", often: 10, gpu: d3d("AMD", "AMD Radeon(TM) Graphics (0x00001638)"), cores: [12, 16], memory: [8, 16], versions: WINDOWS_11, screens: WINDOWS, taskbar: 48 },
  { os: "macos", often: 7, gpu: metal("Apple M1"), cores: [8], memory: [8, 16], versions: MACOS, screens: [[1440, 900, 2], [1680, 1050, 2]], taskbar: 25 },
  { os: "macos", often: 6, gpu: metal("Apple M2"), cores: [8], memory: [8, 16], versions: MACOS, screens: [[1470, 956, 2]], taskbar: 33 },
  { os: "macos", often: 6, gpu: metal("Apple M3"), cores: [8], memory: [8, 16], versions: MACOS, screens: [[1470, 956, 2], [1512, 982, 2]], taskbar: 33 },
  { os: "macos", often: 5, gpu: metal("Apple M4"), cores: [10], memory: [16, 32], versions: MACOS, screens: [[1470, 956, 2], [1512, 982, 2]], taskbar: 33 },
  { os: "linux", often: 2, gpu: mesa("Intel", "Mesa Intel(R) UHD Graphics 630 (CFL GT2)"), cores: [8, 12], memory: [8, 16], versions: ["6.8.0", "6.14.0"], screens: LINUX, taskbar: 32 },
  { os: "linux", often: 2, gpu: mesa("Intel", "Mesa Intel(R) Iris(R) Xe Graphics (TGL GT2)"), cores: [8], memory: [16], versions: ["6.8.0", "6.14.0"], screens: LINUX, taskbar: 32 },
];

/** The ready ones: a place, and the number of a machine above. */
export const READY = [["berlin", 0], ["new-york", 2], ["london", 7], ["amsterdam", 9], ["warsaw", 4], ["tokyo", 1]];
export const COLORS = ["#6b7cff", "#4fb7a5", "#e0a04f", "#d9708f", "#8f78e0", "#5aa6e6"];
