// Copyright 2027 The fnq Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

#ifndef COMPONENTS_FNQ_MASK_USER_AGENT_H_
#define COMPONENTS_FNQ_MASK_USER_AGENT_H_

#include <string>

#include "third_party/blink/public/common/user_agent/user_agent_metadata.h"

namespace fnq_mask {

struct Mask;

// The User-Agent header and navigator.userAgent.
std::string UserAgent(const Mask& mask);

// The Sec-CH-UA headers and navigator.userAgentData.
blink::UserAgentMetadata UserAgentData(const Mask& mask);

}  // namespace fnq_mask

#endif  // COMPONENTS_FNQ_MASK_USER_AGENT_H_
