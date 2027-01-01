// Copyright 2027 The fnq Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

// What fnq has found for the address bar, and how it stands among the
// browser's own rows.

#ifndef COMPONENTS_OMNIBOX_BROWSER_FNQ_ROWS_H_
#define COMPONENTS_OMNIBOX_BROWSER_FNQ_ROWS_H_

#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "base/functional/callback.h"
#include "base/time/time.h"
#include "base/values.h"
#include "components/omnibox/browser/autocomplete_match.h"
#include "ui/base/window_open_disposition.h"

class AutocompleteInput;
class AutocompleteProvider;
class TemplateURLService;

// Sends a row back to fnq, which opens it.
using FnqOpener =
    base::RepeatingCallback<void(const std::string& row,
                                 ui::mojom::WindowOpenDisposition)>;

struct FnqAnswer {
  FnqAnswer();
  FnqAnswer(FnqAnswer&&);
  FnqAnswer& operator=(FnqAnswer&&);
  ~FnqAnswer();

  // Null if it is not what fnq sends.
  static std::optional<FnqAnswer> Parse(std::string_view json);

  std::u16string text;  // what was asked
  base::TimeTicks at;
  base::ListValue rows;
  std::optional<base::DictValue> sum;
  std::u16string fix;  // the same keys in the other keyboard layout
  bool fix_found = false;
};

// Whether fnq is asked about this text. Searches with a shortcut are none of
// its business.
bool FnqKnows(std::u16string_view text);

// Puts `matches` in order, with the rows of `answer` among them. The answer may
// be one for the text of a moment ago: its rows stay if they fit this text too,
// so that the list does not flicker.
void ArrangeFnqRows(const AutocompleteInput& input,
                    const FnqAnswer* answer,
                    AutocompleteProvider* provider,
                    TemplateURLService* template_urls,
                    const FnqOpener& open,
                    std::vector<AutocompleteMatch>* matches);

#endif  // COMPONENTS_OMNIBOX_BROWSER_FNQ_ROWS_H_
