// Copyright 2027 The fnq Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

#include "components/omnibox/browser/fnq_order.h"

#include <algorithm>
#include <optional>
#include <utility>

namespace fnq {

namespace {

constexpr size_t kRows = 8;

bool IsSpace(char16_t c) {
  return c == u' ' || (c >= u'\t' && c <= u'\r') || c == u'\u00a0' ||
         (c >= u'\u2000' && c <= u'\u200a') || c == u'\u202f' ||
         c == u'\u3000';
}

}  // namespace

Row::Row() = default;
Row::Row(Kind kind,
         std::u16string title,
         std::string url,
         int score,
         double visits,
         bool typed)
    : kind(kind),
      title(std::move(title)),
      url(std::move(url)),
      score(score),
      visits(visits),
      typed(typed) {}
Row::Row(const Row&) = default;
Row::Row(Row&&) = default;
Row& Row::operator=(const Row&) = default;
Row& Row::operator=(Row&&) = default;
Row::~Row() = default;

std::vector<std::u16string> Words(std::u16string_view text) {
  std::vector<std::u16string> words;
  bool inside = false;
  for (char16_t c : text) {
    if (IsSpace(c)) {
      inside = false;
      continue;
    }
    if (!inside) {
      words.emplace_back();
    }
    inside = true;
    words.back().push_back(c);
  }
  return words;
}

int Score(const std::vector<std::u16string>& words,
          std::u16string_view title,
          std::u16string_view extra,
          bool (*is_letter_or_digit)(char16_t)) {
  int total = 0;
  for (const std::u16string& word : words) {
    const size_t at = title.find(word);
    if (at == 0) {
      total += 4;
    } else if (at != std::u16string_view::npos) {
      total += is_letter_or_digit(title.substr(at - 1, 1).front()) ? 2 : 3;
    } else if (extra.find(word) != std::u16string_view::npos) {
      total += 1;
    } else {
      return 0;
    }
  }
  return total;
}

std::vector<size_t> Order(const std::vector<Row>& rows,
                          std::u16string_view meant) {
  std::optional<size_t> sum, address, search, again;
  std::vector<size_t> rest;
  for (size_t i = 0; i < rows.size(); ++i) {
    std::optional<size_t>* only = nullptr;
    switch (rows[i].kind) {
      case Kind::kSum:
        only = &sum;
        break;
      case Kind::kAddress:
        only = &address;
        break;
      case Kind::kSearch:
        only = &search;
        break;
      case Kind::kSearchAgain:
        only = &again;
        break;
      default:
        rest.push_back(i);
        continue;
    }
    if (!only->has_value()) {
      *only = i;
    }
  }

  // One row for one address: the tab before the bookmark before the page.
  const std::vector<size_t> all = rest;
  std::erase_if(rest, [&](size_t i) {
    return !rows[i].url.empty() && std::ranges::any_of(all, [&](size_t j) {
      return j != i && rows[j].url == rows[i].url &&
             (rows[j].kind < rows[i].kind ||
              (rows[j].kind == rows[i].kind && j < i));
    });
  });
  std::ranges::stable_sort(rest, [&](size_t i, size_t j) {
    const Row &a = rows[i], &b = rows[j];
    if (a.score != b.score) {
      return a.score > b.score;
    }
    return a.kind != b.kind ? a.kind < b.kind : a.visits > b.visits;
  });

  std::optional<size_t> open;
  if (address) {
    const auto there = std::ranges::find_if(
        rest, [&](size_t i) { return rows[i].url == rows[*address].url; });
    if (there != rest.end()) {
      if (rows[*there].kind == Kind::kTab) {
        open = *there;
      }
      rest.erase(there);
    }
  }

  std::optional<size_t> first;
  if (sum) {
    first = sum;
  } else if (address) {
    first = open && !rows[*address].typed ? open : address;
  } else if (meant.size() > 1) {
    const auto best = std::ranges::find_if(rest, [&](size_t i) {
      return rows[i].kind != Kind::kSuggestion &&
             rows[i].title.starts_with(meant);
    });
    if (best != rest.end()) {
      first = *best;
      rest.erase(best);
    }
  }
  if (sum && address) {
    rest.insert(rest.begin(), *address);
  }
  if (open && first != open) {
    rest.insert(rest.begin(), *open);
  }

  std::vector<size_t> shown;
  if (first) {
    shown.push_back(*first);
  }
  if (search) {
    shown.push_back(*search);
  }
  const size_t room = kRows - shown.size() - (again ? 1 : 0);
  shown.insert(shown.end(), rest.begin(),
               rest.begin() + std::min(rest.size(), room));
  if (again) {
    shown.push_back(*again);
  }
  return shown;
}

}  // namespace fnq
