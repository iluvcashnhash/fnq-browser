// Copyright 2027 The fnq Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

#include "components/fnq_mask/user_agent.h"

#include <string_view>

#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "components/embedder_support/user_agent_utils.h"
#include "components/fnq_mask/mask.h"
#include "components/version_info/version_info.h"
#include "third_party/blink/public/common/user_agent/user_agent_brand_version_type.h"

namespace fnq_mask {

std::string UserAgent(const Mask& mask) {
  // Chrome names the same versions for everybody. The real one is in the hints.
  std::string_view system;
  switch (mask.os) {
    case Os::kWindows:
      system = "Windows NT 10.0; Win64; x64";
      break;
    case Os::kMacos:
      system = "Macintosh; Intel Mac OS X 10_15_7";
      break;
    case Os::kLinux:
      system = "X11; Linux x86_64";
      break;
  }
  return base::StrCat({"Mozilla/5.0 (", system,
                       ") AppleWebKit/537.36 (KHTML, like Gecko) Chrome/",
                       base::NumberToString(mask.chrome),
                       ".0.0.0 Safari/537.36"});
}

blink::UserAgentMetadata UserAgentData(const Mask& mask) {
  const std::string major = base::NumberToString(mask.chrome);
  // Only the full version of this very browser is known.
  const std::string full = major == version_info::GetMajorVersionNumber()
                               ? std::string(version_info::GetVersionNumber())
                               : base::StrCat({major, ".0.0.0"});
  const auto brands = [&](const std::string& version,
                          blink::UserAgentBrandVersionType type) {
    return embedder_support::GenerateBrandVersionList(
        mask.chrome, "Google Chrome", version, type);
  };

  blink::UserAgentMetadata data;
  data.brand_version_list =
      brands(major, blink::UserAgentBrandVersionType::kMajorVersion);
  data.brand_full_version_list =
      brands(full, blink::UserAgentBrandVersionType::kFullVersion);
  data.full_version = full;
  data.mobile = false;
  data.form_factors = {blink::kDesktopFormFactor};
  data.bitness = "64";
  data.wow64 = false;
  data.architecture = "x86";
  data.platform_version = mask.os_version;
  switch (mask.os) {
    case Os::kWindows:
      data.platform = "Windows";
      break;
    case Os::kMacos:
      data.platform = "macOS";
      if (mask.gpu_renderer.contains("Apple M")) {
        data.architecture = "arm";
      }
      break;
    case Os::kLinux:
      data.platform = "Linux";
      // Chrome leaves it empty there.
      data.platform_version.clear();
      break;
  }
  return data;
}

}  // namespace fnq_mask
