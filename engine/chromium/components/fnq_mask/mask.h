// Copyright 2027 The fnq Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

#ifndef COMPONENTS_FNQ_MASK_MASK_H_
#define COMPONENTS_FNQ_MASK_MASK_H_

#include <stdint.h>

#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "base/types/expected.h"
#include "base/values.h"

namespace fnq_mask {

// The dictionary of masks in the profile, from the id of a container to its
// mask.
inline constexpr char kMasksPref[] = "fnq.masks";

// The mask of a renderer process, as base64 of its JSON.
inline constexpr char kMaskSwitch[] = "fnq-mask";

// Containers of masks start with this, so that none of Helium's is ever taken
// for one, and a mask that got lost is noticed.
inline constexpr std::string_view kIdPrefix = "m-";

// A mask with a tunnel whose address nobody knows yet.
inline constexpr std::string_view kProxyWait = "wait";

enum class Os { kWindows, kMacos, kLinux };

struct Location {
  friend bool operator==(const Location&, const Location&) = default;

  double latitude = 0;
  double longitude = 0;
  double accuracy = 0;
};

// What the sites in one container are told about the computer. Every field has
// been checked by ParseMask().
struct Mask {
  Mask();
  Mask(const Mask&);
  Mask& operator=(const Mask&);
  Mask(Mask&&);
  Mask& operator=(Mask&&);
  ~Mask();

  std::string id;
  bool temporary = false;
  std::string name;
  // 0xRRGGBB
  uint32_t color = 0;

  std::string timezone;
  std::vector<std::string> languages;
  Os os = Os::kWindows;
  std::string os_version;
  int chrome = 0;
  int screen_width = 0;
  int screen_height = 0;
  int taskbar = 0;
  int cores = 0;
  int memory = 0;
  std::string gpu_vendor;
  std::string gpu_renderer;
  // Without one, sites that ask are refused.
  std::optional<Location> location;
  // Empty for the usual network, kProxyWait, or scheme://host:port. With the
  // last two nothing leaves the container past the proxy.
  std::string proxy;
};

// Reads a mask and checks every field. One that is wrong, missing or unknown
// refuses the whole mask. The error says which.
base::expected<Mask, std::string> ParseMask(std::string_view json);
base::expected<Mask, std::string> MaskFromDict(const base::DictValue& dict);

base::DictValue MaskToDict(const Mask& mask);

bool IsMaskId(std::string_view id);

// Whether `text` is one of the values of Mask::proxy that are not empty.
bool IsProxy(std::string_view text);

// Whether the proxy is a program on this computer.
bool IsLocalProxy(std::string_view proxy);

// Whether sites are told the same. Name, color and how long a mask is kept are
// nothing that they learn, and the proxy can change at any time.
bool SameAnswers(const Mask& a, const Mask& b);

// The value of kMaskSwitch. Only says whether there is a proxy, not where.
std::string MaskToSwitch(const Mask& mask);

// The mask of this process. Null in the browser, in tabs without one and in
// pages of the browser and of extensions.
const Mask* Current();

// "de-DE,de,en-US,en"
std::string LanguageList(const Mask& mask);

// What navigator.platform says.
std::string_view NavigatorPlatform(const Mask& mask);

// What WebGPU says about a card with the WebGL name of this mask. Empty if it
// is not sure, as browsers do with unknown cards.
struct Gpu {
  std::string_view vendor;
  std::string_view architecture;
};
Gpu WebGpuNames(const Mask& mask);

}  // namespace fnq_mask

#endif  // COMPONENTS_FNQ_MASK_MASK_H_
