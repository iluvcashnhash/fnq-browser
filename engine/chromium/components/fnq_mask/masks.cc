// Copyright 2027 The fnq Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

#include "components/fnq_mask/masks.h"

#include <memory>
#include <string_view>
#include <utility>

#include "base/check_deref.h"
#include "base/feature_list.h"
#include "brave/components/containers/content/browser/storage_partition_utils.h"
#include "brave/components/containers/core/common/features.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "components/user_prefs/user_prefs.h"
#include "components/version_info/version_info.h"
#include "content/public/browser/browser_context.h"
#include "content/public/browser/storage_partition_config.h"

namespace fnq_mask {

namespace {

const char kUserDataKey[] = "fnq_masks";

// Stands in for a mask that got lost, for example with the preferences. The
// container still has the cookies of its tabs, and they must not meet the
// truth, so nothing gets out: it waits for a proxy that never comes.
Mask Lost(const std::string& id) {
  Mask mask;
  mask.id = id;
  mask.timezone = "Europe/London";
  mask.languages = {"en-US", "en"};
  mask.os_version = "15.0.0";
  mask.chrome = version_info::GetMajorVersionNumberAsInt();
  mask.screen_width = 1920;
  mask.screen_height = 1080;
  mask.taskbar = 48;
  mask.cores = 8;
  mask.memory = 8;
  mask.name = "Lost";
  mask.gpu_vendor = "Google Inc. (Intel)";
  mask.gpu_renderer =
      "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 "
      "vs_5_0 ps_5_0, D3D11)";
  mask.proxy = kProxyWait;
  return mask;
}

}  // namespace

Masks::Masks(PrefService& prefs) : prefs_(prefs) {}

Masks::~Masks() = default;

// static
Masks& Masks::For(content::BrowserContext* context) {
  if (!context->GetUserData(kUserDataKey)) {
    context->SetUserData(kUserDataKey,
                         std::make_unique<Masks>(
                             CHECK_DEREF(user_prefs::UserPrefs::Get(context))));
  }
  return CHECK_DEREF(static_cast<Masks*>(context->GetUserData(kUserDataKey)));
}

// static
const Mask* Masks::Of(content::BrowserContext* context,
                      const content::StoragePartitionConfig& partition) {
  if (!base::FeatureList::IsEnabled(containers::features::kContainers)) {
    return nullptr;
  }
  const std::string_view id =
      containers::GetContainerIdFromStoragePartitionConfig(partition);
  return id.starts_with(kIdPrefix) ? For(context).Wear(std::string(id))
                                   : nullptr;
}

base::expected<void, std::string> Masks::Keep(Mask mask) {
  Known* known = Find(mask.id);
  if (known && known->worn && !SameAnswers(known->mask, mask)) {
    return base::unexpected(
        "Another mask with this id is in use until the browser restarts.");
  }
  if (known && mask.proxy == kProxyWait && !known->mask.proxy.empty()) {
    mask.proxy = known->mask.proxy;
  }
  Save(mask);
  const std::string id = mask.id;
  known_[id].mask = std::move(mask);
  return base::ok();
}

bool Masks::SetProxy(const std::string& id, const std::string& proxy) {
  Known* known = Find(id);
  if (!known) {
    return false;
  }
  known->mask.proxy = proxy;
  Save(known->mask);
  return true;
}

Masks::Known* Masks::Find(const std::string& id) {
  if (const auto found = known_.find(id); found != known_.end()) {
    return &found->second;
  }
  const base::DictValue* kept = prefs_->GetDict(kMasksPref).FindDict(id);
  if (!kept) {
    return nullptr;
  }
  base::expected<Mask, std::string> mask = MaskFromDict(*kept);
  if (!mask.has_value() || mask->id != id) {
    return nullptr;
  }
  // This address is from an earlier start of the browser. Another program may
  // listen there by now.
  if (IsLocalProxy(mask->proxy)) {
    mask->proxy = kProxyWait;
  }
  Known& known = known_[id];
  known.mask = *std::move(mask);
  return &known;
}

const Mask* Masks::Wear(const std::string& id) {
  Known* known = Find(id);
  if (!known) {
    known = &known_[id];
    known->mask = Lost(id);
  }
  known->worn = true;
  return &known->mask;
}

void Masks::Save(const Mask& mask) {
  ScopedDictPrefUpdate(&*prefs_, kMasksPref)->Set(mask.id, MaskToDict(mask));
}

}  // namespace fnq_mask
