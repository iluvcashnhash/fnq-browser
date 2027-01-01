// Copyright 2027 The fnq Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

#include "components/fnq_mask/mask.h"

#include <algorithm>
#include <cmath>
#include <initializer_list>
#include <memory>
#include <utility>

#include "base/base64.h"
#include "base/command_line.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/no_destructor.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/strings/stringprintf.h"
#include "base/strings/utf_string_conversions.h"
#include "third_party/icu/source/common/unicode/unistr.h"
#include "third_party/icu/source/i18n/unicode/timezone.h"

namespace fnq_mask {

namespace {

constexpr size_t kMaxJson = 8192;
constexpr size_t kMaxId = 64;
constexpr size_t kMaxName = 60;
constexpr size_t kMaxLanguages = 8;

// `text` has from one to `most` characters, all of which are `good`.
template <typename Good>
bool IsMadeOf(std::string_view text, size_t most, Good good) {
  return !text.empty() && text.size() <= most &&
         std::ranges::all_of(text, good);
}

bool IsPrintable(std::string_view text, size_t most) {
  return IsMadeOf(text, most, [](char c) { return c >= 0x20 && c <= 0x7e; });
}

// A field that nobody knows could be a wish that is not fulfilled, so it must
// not pass in silence.
bool HasOnly(const base::DictValue& dict,
             std::initializer_list<std::string_view> names) {
  return std::ranges::all_of(dict, [&](const auto& entry) {
    return std::ranges::find(names, std::string_view(entry.first)) !=
           names.end();
  });
}

std::optional<int> Whole(const base::DictValue& dict,
                         std::string_view name,
                         int low,
                         int high) {
  std::optional<int> value = dict.FindInt(name);
  return value && *value >= low && *value <= high ? value : std::nullopt;
}

std::optional<double> Number(const base::DictValue& dict,
                             std::string_view name,
                             double low,
                             double high) {
  std::optional<double> value = dict.FindDouble(name);
  return value && std::isfinite(*value) && *value >= low && *value <= high
             ? value
             : std::nullopt;
}

bool IsName(std::string_view name) {
  return base::IsStringUTF8(name) &&
         base::UTF8ToUTF16(name).size() <= kMaxName &&
         !base::TrimWhitespaceASCII(name, base::TRIM_ALL).empty() &&
         std::ranges::none_of(name, [](char c) {
           return static_cast<unsigned char>(c) < 0x20 || c == 0x7f;
         });
}

std::optional<uint32_t> Color(std::string_view text) {
  uint32_t color;
  if (text.size() != 7 || text[0] != '#' ||
      !IsMadeOf(text.substr(1), 6, base::IsHexDigit<char>) ||
      !base::HexStringToUInt(text.substr(1), &color)) {
    return std::nullopt;
  }
  return color;
}

bool IsTimezone(const std::string& name) {
  if (!IsMadeOf(name, 64, [](char c) {
        return base::IsAsciiAlphaNumeric(c) || c == '/' || c == '_' ||
               c == '-' || c == '+';
      })) {
    return false;
  }
  // ICU takes an unknown name for UTC, and that would be a very rare mask.
  std::unique_ptr<icu::TimeZone> zone(
      icu::TimeZone::createTimeZone(icu::UnicodeString::fromUTF8(name)));
  return zone && *zone != icu::TimeZone::getUnknown();
}

// "de", "de-DE", "zh-Hant-TW"
bool IsLanguage(std::string_view tag) {
  if (tag.empty() || tag.size() > 35) {
    return false;
  }
  const std::vector<std::string_view> parts = base::SplitStringPiece(
      tag, "-", base::KEEP_WHITESPACE, base::SPLIT_WANT_ALL);
  return parts[0].size() >= 2 &&
         IsMadeOf(parts[0], 3, base::IsAsciiLower<char>) &&
         std::ranges::all_of(parts, [](std::string_view part) {
           return IsMadeOf(part, 8, base::IsAsciiAlphaNumeric<char>);
         });
}

// "15.0.0"
bool IsVersion(std::string_view text) {
  const std::vector<std::string_view> parts = base::SplitStringPiece(
      text, ".", base::KEEP_WHITESPACE, base::SPLIT_WANT_ALL);
  return parts.size() == 3 &&
         std::ranges::all_of(parts, [](std::string_view part) {
           return IsMadeOf(part, 3, base::IsAsciiDigit<char>);
         });
}

std::optional<Os> OsFromName(std::string_view name) {
  if (name == "windows") {
    return Os::kWindows;
  }
  if (name == "macos") {
    return Os::kMacos;
  }
  if (name == "linux") {
    return Os::kLinux;
  }
  return std::nullopt;
}

std::string_view OsName(Os os) {
  switch (os) {
    case Os::kWindows:
      return "windows";
    case Os::kMacos:
      return "macos";
    case Os::kLinux:
      return "linux";
  }
}

}  // namespace

Mask::Mask() = default;
Mask::Mask(const Mask&) = default;
Mask& Mask::operator=(const Mask&) = default;
Mask::Mask(Mask&&) = default;
Mask& Mask::operator=(Mask&&) = default;
Mask::~Mask() = default;

bool IsMaskId(std::string_view id) {
  // Ids stand in the scheme of saved addresses, where capitals get lost.
  return id.starts_with(kIdPrefix) && id.size() > kIdPrefix.size() &&
         IsMadeOf(id, kMaxId, [](char c) {
           return base::IsAsciiLower(c) || base::IsAsciiDigit(c) || c == '-';
         });
}

// The host becomes part of rules for names, where commas, blanks and stars have
// a meaning.
bool IsProxy(std::string_view text) {
  if (text == kProxyWait) {
    return true;
  }
  const size_t slashes = text.find("://");
  const size_t colon = text.rfind(':');
  if (slashes == std::string_view::npos || colon <= slashes) {
    return false;
  }
  const std::string_view scheme = text.substr(0, slashes);
  const std::string_view host = text.substr(slashes + 3, colon - slashes - 3);
  const std::string_view port = text.substr(colon + 1);
  int number;
  return (scheme == "socks5" || scheme == "http" || scheme == "https") &&
         IsMadeOf(host, 253,
                  [](char c) {
                    return base::IsAsciiAlphaNumeric(c) || c == '.' || c == '-';
                  }) &&
         base::IsAsciiAlphaNumeric(host.front()) &&
         base::IsAsciiAlphaNumeric(host.back()) &&
         IsMadeOf(port, 5, base::IsAsciiDigit<char>) &&
         base::StringToInt(port, &number) && number >= 1 && number <= 65535;
}

bool IsLocalProxy(std::string_view proxy) {
  const size_t slashes = proxy.find("://");
  if (slashes == std::string_view::npos) {
    return false;
  }
  const std::string_view rest = proxy.substr(slashes + 3);
  const std::string host = base::ToLowerASCII(rest.substr(0, rest.rfind(':')));
  return host == "localhost" || host.ends_with(".localhost") ||
         host == "0.0.0.0" || host.starts_with("127.");
}

base::expected<Mask, std::string> MaskFromDict(const base::DictValue& dict) {
  const auto wrong = [](std::string_view field) {
    return base::unexpected(base::StrCat({"Wrong mask: ", field}));
  };
  if (!HasOnly(dict, {"v", "id", "temporary", "name", "color", "timezone",
                      "languages", "os", "osVersion", "chrome", "screen",
                      "cores", "memory", "gpu", "location", "proxy"})) {
    return wrong("unknown field");
  }
  if (dict.FindInt("v") != 1) {
    return wrong("v");
  }

  Mask mask;
  const std::string* id = dict.FindString("id");
  if (!id || !IsMaskId(*id)) {
    return wrong("id");
  }
  mask.id = *id;

  const std::optional<bool> temporary = dict.FindBool("temporary");
  if (!temporary) {
    return wrong("temporary");
  }
  mask.temporary = *temporary;

  const std::string* name = dict.FindString("name");
  if (!name || !IsName(*name)) {
    return wrong("name");
  }
  mask.name = *name;

  const std::string* color = dict.FindString("color");
  const std::optional<uint32_t> rgb = color ? Color(*color) : std::nullopt;
  if (!rgb) {
    return wrong("color");
  }
  mask.color = *rgb;

  const std::string* timezone = dict.FindString("timezone");
  if (!timezone || !IsTimezone(*timezone)) {
    return wrong("timezone");
  }
  mask.timezone = *timezone;

  const base::ListValue* languages = dict.FindList("languages");
  if (!languages || languages->empty() || languages->size() > kMaxLanguages) {
    return wrong("languages");
  }
  for (const base::Value& language : *languages) {
    if (!language.is_string() || !IsLanguage(language.GetString())) {
      return wrong("languages");
    }
    mask.languages.push_back(language.GetString());
  }

  const std::string* os = dict.FindString("os");
  const std::optional<Os> known_os = os ? OsFromName(*os) : std::nullopt;
  if (!known_os) {
    return wrong("os");
  }
  mask.os = *known_os;

  const std::string* os_version = dict.FindString("osVersion");
  if (!os_version || !IsVersion(*os_version)) {
    return wrong("osVersion");
  }
  mask.os_version = *os_version;

  const std::optional<int> chrome = Whole(dict, "chrome", 100, 999);
  if (!chrome) {
    return wrong("chrome");
  }
  mask.chrome = *chrome;

  const base::DictValue* screen = dict.FindDict("screen");
  if (!screen || !HasOnly(*screen, {"width", "height", "taskbar"})) {
    return wrong("screen");
  }
  const std::optional<int> width = Whole(*screen, "width", 800, 7680);
  const std::optional<int> height = Whole(*screen, "height", 600, 4320);
  const std::optional<int> taskbar = Whole(*screen, "taskbar", 0, 200);
  if (!width || !height || !taskbar) {
    return wrong("screen");
  }
  mask.screen_width = *width;
  mask.screen_height = *height;
  mask.taskbar = *taskbar;

  const std::optional<int> cores = Whole(dict, "cores", 1, 128);
  if (!cores) {
    return wrong("cores");
  }
  mask.cores = *cores;

  // Chromium only ever says one of these.
  const std::optional<int> memory = Whole(dict, "memory", 2, 32);
  if (!memory || (*memory & (*memory - 1)) != 0) {
    return wrong("memory");
  }
  mask.memory = *memory;

  const base::DictValue* gpu = dict.FindDict("gpu");
  const std::string* vendor = gpu ? gpu->FindString("vendor") : nullptr;
  const std::string* renderer = gpu ? gpu->FindString("renderer") : nullptr;
  if (!vendor || !renderer || !HasOnly(*gpu, {"vendor", "renderer"}) ||
      !IsPrintable(*vendor, 100) || !IsPrintable(*renderer, 200)) {
    return wrong("gpu");
  }
  mask.gpu_vendor = *vendor;
  mask.gpu_renderer = *renderer;

  // Null has a meaning in both of these, so leaving them out is a mistake.
  const base::Value* location = dict.Find("location");
  if (!location) {
    return wrong("location");
  }
  if (!location->is_none()) {
    const base::DictValue* place = location->GetIfDict();
    if (!place || !HasOnly(*place, {"latitude", "longitude", "accuracy"})) {
      return wrong("location");
    }
    const std::optional<double> latitude = Number(*place, "latitude", -90, 90);
    const std::optional<double> longitude =
        Number(*place, "longitude", -180, 180);
    const std::optional<double> accuracy =
        Number(*place, "accuracy", 1, 100'000);
    if (!latitude || !longitude || !accuracy) {
      return wrong("location");
    }
    mask.location = Location{*latitude, *longitude, *accuracy};
  }

  const base::Value* proxy = dict.Find("proxy");
  if (!proxy || (!proxy->is_none() && !proxy->is_string())) {
    return wrong("proxy");
  }
  if (proxy->is_string()) {
    if (!IsProxy(proxy->GetString())) {
      return wrong("proxy");
    }
    mask.proxy = proxy->GetString();
  }
  return mask;
}

base::expected<Mask, std::string> ParseMask(std::string_view json) {
  std::optional<base::DictValue> dict;
  if (json.size() <= kMaxJson) {
    dict = base::JSONReader::ReadDict(json, base::JSON_PARSE_RFC);
  }
  if (!dict) {
    return base::unexpected("Wrong mask: not JSON");
  }
  return MaskFromDict(*dict);
}

base::DictValue MaskToDict(const Mask& mask) {
  base::ListValue languages;
  for (const std::string& language : mask.languages) {
    languages.Append(language);
  }
  return base::DictValue()
      .Set("v", 1)
      .Set("id", mask.id)
      .Set("temporary", mask.temporary)
      .Set("name", mask.name)
      .Set("color", base::StringPrintf("#%06x", mask.color))
      .Set("timezone", mask.timezone)
      .Set("languages", std::move(languages))
      .Set("os", OsName(mask.os))
      .Set("osVersion", mask.os_version)
      .Set("chrome", mask.chrome)
      .Set("screen", base::DictValue()
                         .Set("width", mask.screen_width)
                         .Set("height", mask.screen_height)
                         .Set("taskbar", mask.taskbar))
      .Set("cores", mask.cores)
      .Set("memory", mask.memory)
      .Set("gpu", base::DictValue()
                      .Set("vendor", mask.gpu_vendor)
                      .Set("renderer", mask.gpu_renderer))
      .Set("location",
           mask.location
               ? base::Value(base::DictValue()
                                 .Set("latitude", mask.location->latitude)
                                 .Set("longitude", mask.location->longitude)
                                 .Set("accuracy", mask.location->accuracy))
               : base::Value())
      .Set("proxy",
           mask.proxy.empty() ? base::Value() : base::Value(mask.proxy));
}

bool SameAnswers(const Mask& a, const Mask& b) {
  Mask other = b;
  other.name = a.name;
  other.color = a.color;
  other.temporary = a.temporary;
  other.proxy = a.proxy;
  return MaskToDict(a) == MaskToDict(other);
}

std::string MaskToSwitch(const Mask& mask) {
  Mask told = mask;
  if (!told.proxy.empty()) {
    told.proxy = kProxyWait;
  }
  return base::Base64Encode(base::WriteJson(MaskToDict(told)).value_or(""));
}

const Mask* Current() {
  static const base::NoDestructor<std::optional<Mask>> current(
      []() -> std::optional<Mask> {
        const base::CommandLine& command_line =
            *base::CommandLine::ForCurrentProcess();
        // Somebody who starts the browser with this switch must not change what
        // the browser itself believes.
        if (!command_line.HasSwitch(kMaskSwitch) ||
            command_line.GetSwitchValueASCII("type") != "renderer") {
          return std::nullopt;
        }
        std::string json;
        // The browser has checked it. Going on without it would tell the truth.
        CHECK(base::Base64Decode(command_line.GetSwitchValueASCII(kMaskSwitch),
                                 &json));
        base::expected<Mask, std::string> mask = ParseMask(json);
        CHECK(mask.has_value()) << mask.error();
        return *std::move(mask);
      }());
  return current->has_value() ? &current->value() : nullptr;
}

std::string LanguageList(const Mask& mask) {
  return base::JoinString(mask.languages, ",");
}

std::string_view NavigatorPlatform(const Mask& mask) {
  switch (mask.os) {
    case Os::kWindows:
      return "Win32";
    case Os::kMacos:
      return "MacIntel";
    case Os::kLinux:
      return "Linux x86_64";
  }
}

Gpu WebGpuNames(const Mask& mask) {
  struct Card {
    std::string_view part;
    Gpu gpu;
  };
  // The first part that stands in the name counts.
  static constexpr Card kCards[] = {
      {"Apple", {"apple", "metal-3"}},
      {"Iris(R) Xe", {"intel", "gen-12lp"}},
      {"UHD Graphics 6", {"intel", "gen-9"}},
      {"Intel", {"intel", ""}},
      {"RTX 50", {"nvidia", "blackwell"}},
      {"RTX 40", {"nvidia", "lovelace"}},
      {"RTX 30", {"nvidia", "ampere"}},
      {"RTX 20", {"nvidia", "turing"}},
      {"GTX 16", {"nvidia", "turing"}},
      {"GTX 10", {"nvidia", "pascal"}},
      {"NVIDIA", {"nvidia", ""}},
      // The graphics inside of Ryzen 5000, which has no number in its name.
      {"0x00001638", {"amd", "gcn-5"}},
      {"AMD", {"amd", ""}},
  };
  for (const Card& card : kCards) {
    if (mask.gpu_renderer.find(card.part) != std::string::npos) {
      return card.gpu;
    }
  }
  return {};
}

}  // namespace fnq_mask
