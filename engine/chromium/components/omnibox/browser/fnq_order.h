// Copyright 2027 The fnq Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

// The order of the rows in the address bar: the best match, the search, the
// rest. extension/lib/address/order.js does the same for the new tab, and both
// must pass tests/e2e/address-order.json. Nothing here needs Chromium, so that
// engine/tools/order.test.mjs can try it without a build.

#ifndef COMPONENTS_OMNIBOX_BROWSER_FNQ_ORDER_H_
#define COMPONENTS_OMNIBOX_BROWSER_FNQ_ORDER_H_

#include <stddef.h>

#include <string>
#include <string_view>
#include <vector>

namespace fnq {

// From kTab on, the order decides between equal scores.
enum class Kind {
  kSum,
  kAddress,
  kSearch,
  kSearchAgain,  // the same keys in the other keyboard layout
  kTab,
  kFolder,
  kBoard,
  kBook,
  kMedia,
  kDo,
  kMark,
  kItem,
  kCard,
  kOld,
  kPage,
  kSuggestion,
};

struct Row {
  Row();
  explicit Row(Kind kind,
               std::u16string title = {},
               std::string url = {},
               int score = 0,
               double visits = 0,
               bool typed = false);
  Row(const Row&);
  Row(Row&&);
  Row& operator=(const Row&);
  Row& operator=(Row&&);
  ~Row();

  Kind kind = Kind::kPage;
  std::u16string title;  // in small letters, with е for ё
  std::string url;
  int score = 0;
  double visits = 0;
  bool typed = false;  // an address that was typed in full and not completed
};

std::vector<std::u16string> Words(std::u16string_view text);

// Every word has to be there. The beginning of a word counts more than its
// middle. All texts are in small letters.
int Score(const std::vector<std::u16string>& words,
          std::u16string_view title,
          std::u16string_view extra,
          bool (*is_letter_or_digit)(char16_t));

// The places in `rows` of those that are shown, from the top. `meant` is the
// text that the rows were found with.
std::vector<size_t> Order(const std::vector<Row>& rows,
                          std::u16string_view meant);

}  // namespace fnq

#endif  // COMPONENTS_OMNIBOX_BROWSER_FNQ_ORDER_H_
