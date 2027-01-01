// Copyright 2027 The fnq Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

#ifndef COMPONENTS_FNQ_MASK_MASKS_H_
#define COMPONENTS_FNQ_MASK_MASKS_H_

#include <map>
#include <string>

#include "base/memory/raw_ref.h"
#include "base/supports_user_data.h"
#include "base/types/expected.h"
#include "components/fnq_mask/mask.h"

class PrefService;

namespace content {
class BrowserContext;
class StoragePartitionConfig;
}  // namespace content

namespace fnq_mask {

// The masks of one profile. They lie in its preferences, so a tab that comes
// back after a restart wears the same one.
class Masks : public base::SupportsUserData::Data {
 public:
  explicit Masks(PrefService& prefs);
  Masks(const Masks&) = delete;
  Masks& operator=(const Masks&) = delete;
  ~Masks() override;

  static Masks& For(content::BrowserContext* context);

  // The mask that pages in this partition wear, or null. The first question
  // settles it until the browser quits: headers, processes and workers of one
  // container must never tell two stories.
  static const Mask* Of(content::BrowserContext* context,
                        const content::StoragePartitionConfig& partition);

  // Keeps a mask. Fails if its container already wears another one. "wait" does
  // not take away a proxy that is already known.
  base::expected<void, std::string> Keep(Mask mask);

  // Changes only the proxy of a mask, see Mask::proxy. False if there is no
  // such mask.
  bool SetProxy(const std::string& id, const std::string& proxy);

 private:
  struct Known {
    Mask mask;
    // Whether a page may already have seen it.
    bool worn = false;
  };

  // The mask as it is now, from memory or from the preferences.
  Known* Find(const std::string& id);
  const Mask* Wear(const std::string& id);
  void Save(const Mask& mask);

  const raw_ref<PrefService> prefs_;
  std::map<std::string, Known> known_;
};

}  // namespace fnq_mask

#endif  // COMPONENTS_FNQ_MASK_MASKS_H_
