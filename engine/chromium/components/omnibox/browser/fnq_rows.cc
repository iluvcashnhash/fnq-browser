// Copyright 2027 The fnq Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

#include "components/omnibox/browser/fnq_rows.h"

#include <algorithm>
#include <utility>

#include "base/containers/fixed_flat_map.h"
#include "base/i18n/case_conversion.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "components/omnibox/browser/actions/omnibox_action.h"
#include "components/omnibox/browser/autocomplete_input.h"
#include "components/omnibox/browser/autocomplete_provider.h"
#include "components/omnibox/browser/base_search_provider.h"
#include "components/omnibox/browser/fnq_order.h"
#include "components/search_engines/template_url.h"
#include "components/search_engines/template_url_service.h"
#include "third_party/icu/source/common/unicode/uchar.h"
#include "url/gurl.h"

namespace {

using fnq::Kind;
using Type = omnibox::AutocompleteMatchType;

constexpr size_t kRowsBeforeTyping = 6;

constexpr auto kKinds = base::MakeFixedFlatMap<std::string_view, Kind>({
    {"board", Kind::kBoard},
    {"book", Kind::kBook},
    {"card", Kind::kCard},
    {"do", Kind::kDo},
    {"folder", Kind::kFolder},
    {"item", Kind::kItem},
    {"mark", Kind::kMark},
    {"media", Kind::kMedia},
    {"old", Kind::kOld},
    {"page", Kind::kPage},
    {"tab", Kind::kTab},
});

// Opens something that is no page: a folder, a board, a tab, an action.
class FnqAction : public OmniboxAction {
 public:
  FnqAction(const std::u16string& title, std::string row, FnqOpener open)
      : OmniboxAction(LabelStrings(title, title, u"", title), GURL()),
        row_(std::move(row)),
        open_(std::move(open)) {}

  // OmniboxAction:
  void Execute(ExecutionContext& context) const override {
    open_.Run(row_, context.disposition_);
  }
  OmniboxActionId ActionId() const override {
    return OmniboxActionId::EXTENSION_ACTION;
  }

 private:
  ~FnqAction() override = default;

  const std::string row_;
  const FnqOpener open_;
};

std::u16string Plain(std::u16string_view text) {
  std::u16string plain = base::i18n::ToLower(text);
  std::ranges::replace(plain, u'ё', u'е');
  return plain;
}

bool IsLetterOrDigit(char16_t c) {
  return u_isalnum(c);
}

std::u16string Text(const base::DictValue& row, std::string_view name) {
  const std::string* text = row.FindString(name);
  return text ? AutocompleteMatch::SanitizeString(base::UTF8ToUTF16(*text))
              : std::u16string();
}

// The rows with what the order needs to know about them.
struct List {
  void Add(fnq::Row row, AutocompleteMatch match) {
    rows.push_back(std::move(row));
    matches.push_back(std::move(match));
  }

  std::vector<fnq::Row> rows;
  std::vector<AutocompleteMatch> matches;
};

AutocompleteMatch MatchOf(const base::DictValue& row,
                          Kind kind,
                          size_t number,
                          AutocompleteProvider* provider,
                          const FnqOpener& open) {
  // Its own pages and bookmarks the browser can open itself.
  const std::string* address = row.FindString("url");
  const GURL url(address ? *address : std::string());
  const bool is_page = (kind == Kind::kPage || kind == Kind::kMark) &&
                       url.SchemeIsHTTPOrHTTPS();

  AutocompleteMatch match(provider, 1, false,
                          is_page ? Type::kHistoryTitle : Type::kPedal);
  match.contents = Text(row, "title");
  match.contents_class.emplace_back(0, ACMatchClassification::NONE);
  match.description = Text(row, "note");
  if (!match.description.empty()) {
    match.description_class.emplace_back(0, ACMatchClassification::DIM);
  }
  match.fill_into_edit =
      url.is_valid() ? base::UTF8ToUTF16(url.spec()) : match.contents;
  if (is_page) {
    match.destination_url = url;
    match.transition = ui::PAGE_TRANSITION_TYPED;
    return match;
  }
  // Nothing ever goes there. Rows are told apart by it, and no tab has it.
  match.has_tab_match = false;
  match.destination_url =
      GURL(base::StrCat({"about:blank#fnq-", base::NumberToString(number)}));
  match.transition = ui::PAGE_TRANSITION_GENERATED;
  match.takeover_action = base::MakeRefCounted<FnqAction>(
      match.contents, base::WriteJson(row).value_or("{}"), open);
  return match;
}

std::optional<AutocompleteMatch> SearchFor(const std::u16string& text,
                                           const AutocompleteInput& input,
                                           AutocompleteProvider* provider,
                                           TemplateURLService* template_urls) {
  const TemplateURL* engine =
      template_urls ? template_urls->GetDefaultSearchProvider() : nullptr;
  if (!engine) {
    return std::nullopt;
  }
  AutocompleteMatch match = BaseSearchProvider::CreateOnDeviceSearchSuggestion(
      provider, input, text, 1, engine, template_urls->search_terms_data(),
      TemplateURLRef::NO_SUGGESTION_CHOSEN, /*is_tail_suggestion=*/false);
  match.type = Type::kSearchWhatYouTyped;
  return match;
}

Kind KindOf(const AutocompleteMatch& match) {
  if (AutocompleteMatch::IsSearchType(match.type)) {
    return Kind::kSuggestion;
  }
  switch (match.type) {
    case Type::kOpenTab:
      return Kind::kTab;
    case Type::kBookmarkTitle:
      return Kind::kMark;
    case Type::kPedal:
      return Kind::kDo;
    case Type::kHistoryUrl:
    case Type::kHistoryTitle:
    case Type::kHistoryBody:
    case Type::kHistoryKeyword:
      return Kind::kPage;
    default:
      return Kind::kSuggestion;
  }
}

}  // namespace

FnqAnswer::FnqAnswer() = default;
FnqAnswer::FnqAnswer(FnqAnswer&&) = default;
FnqAnswer& FnqAnswer::operator=(FnqAnswer&&) = default;
FnqAnswer::~FnqAnswer() = default;

// static
std::optional<FnqAnswer> FnqAnswer::Parse(std::string_view json) {
  std::optional<base::DictValue> given =
      base::JSONReader::ReadDict(
          json, base::JSON_PARSE_RFC | base::JSON_REPLACE_INVALID_CHARACTERS);
  if (!given) {
    return std::nullopt;
  }
  const std::string* text = given->FindString("text");
  base::ListValue* rows = given->FindList("rows");
  if (!text || !rows) {
    return std::nullopt;
  }
  FnqAnswer answer;
  answer.text = base::UTF8ToUTF16(*text);
  answer.at = base::TimeTicks::Now();
  answer.rows = std::move(*rows);
  if (base::DictValue* sum = given->FindDict("sum")) {
    answer.sum = std::move(*sum);
  }
  if (const base::DictValue* fix = given->FindDict("fix")) {
    answer.fix = Text(*fix, "text");
    answer.fix_found = fix->FindBool("found").value_or(false);
  }
  return answer;
}

bool FnqKnows(std::u16string_view text) {
  return !text.starts_with(u'!') && !text.starts_with(u'@');
}

void ArrangeFnqRows(const AutocompleteInput& input,
                    const FnqAnswer* answer,
                    AutocompleteProvider* provider,
                    TemplateURLService* template_urls,
                    const FnqOpener& open,
                    std::vector<AutocompleteMatch>* matches) {
  const bool before_typing = input.IsZeroSuggest() || input.text().empty();
  const bool fresh =
      answer &&
      answer->text == (before_typing ? std::u16string() : input.text());

  if (before_typing) {
    if (!fresh || answer->rows.empty()) {
      return;
    }
    std::vector<AutocompleteMatch> shown;
    for (const base::Value& value : answer->rows) {
      const base::DictValue* row = value.GetIfDict();
      const std::string* name = row ? row->FindString("kind") : nullptr;
      const auto kind = name ? kKinds.find(*name) : kKinds.end();
      if (kind != kKinds.end() && !Text(*row, "title").empty() &&
          shown.size() < kRowsBeforeTyping) {
        shown.push_back(
            MatchOf(*row, kind->second, shown.size(), provider, open));
      }
    }
    *matches = std::move(shown);
    return;
  }

  const std::u16string typed =
      base::CollapseWhitespace(input.text(), /*trim_sequences=*/false);
  const bool fixed = fresh && answer->fix_found && !answer->fix.empty();
  const std::u16string meant = Plain(fixed ? answer->fix : typed);
  const std::vector<std::u16string> words = fnq::Words(meant);
  const auto score = [&](std::u16string_view title, std::u16string_view extra) {
    return fnq::Score(words, title, extra, &IsLetterOrDigit);
  };

  List list;
  std::optional<AutocompleteMatch> search;
  for (size_t i = 0; i < matches->size(); ++i) {
    AutocompleteMatch& match = (*matches)[i];
    // Rows of the last answer come from the answer itself, see below.
    if (match.provider == provider) {
      continue;
    }
    const bool is_search = AutocompleteMatch::IsSearchType(match.type);
    fnq::Row row;
    row.url = is_search ? std::string() : match.destination_url.spec();
    if (i == 0 && !is_search && match.allowed_to_be_default_match) {
      row.kind = Kind::kAddress;
      row.typed = match.inline_autocompletion.empty();
    } else if (match.type == Type::kSearchWhatYouTyped) {
      // One that was copied from the text of a moment ago is of no use.
      if (!search && !fixed &&
          base::CollapseWhitespace(match.fill_into_edit, false) == typed) {
        search = std::move(match);
      }
      continue;
    } else if (match.type == Type::kUrlWhatYouTyped) {
      continue;  // a single word as the name of a computer
    } else {
      row.kind = KindOf(match);
      const bool titled = !is_search && !match.description.empty();
      row.title = Plain(titled ? match.description : match.contents);
      if (!is_search) {
        row.score = score(row.title, Plain(base::UTF8ToUTF16(row.url)));
      }
    }
    list.Add(std::move(row), std::move(match));
  }

  if (answer) {
    for (const base::Value& value : answer->rows) {
      const base::DictValue* row = value.GetIfDict();
      const std::string* name = row ? row->FindString("kind") : nullptr;
      const auto kind = name ? kKinds.find(*name) : kKinds.end();
      const std::u16string title = row ? Text(*row, "title") : std::u16string();
      if (kind == kKinds.end() || title.empty()) {
        continue;
      }
      fnq::Row about;
      about.kind = kind->second;
      about.title = Plain(title);
      about.score = score(about.title, Plain(Text(*row, "extra")));
      if (!about.score) {
        continue;
      }
      about.visits = row->FindDouble("visits").value_or(0);
      if (const std::string* url = row->FindString("url")) {
        const GURL address(*url);
        about.url = address.is_valid() ? address.spec() : std::string();
      }
      list.Add(std::move(about), MatchOf(*row, kind->second, list.rows.size(),
                                         provider, open));
    }
  }
  if (fresh && answer->sum && answer->sum->FindString("text")) {
    base::DictValue sum = answer->sum->Clone();
    sum.Set("kind", "sum");
    sum.Set("title", *sum.FindString("text"));
    list.Add(fnq::Row(Kind::kSum),
             MatchOf(sum, Kind::kSum, list.rows.size(), provider, open));
  }

  if (!search) {
    search = SearchFor(fixed ? answer->fix : typed, input, provider,
                       template_urls);
  }
  if (search) {
    list.Add(fnq::Row(Kind::kSearch), *std::move(search));
  }
  if (fresh && !answer->fix.empty()) {
    std::optional<AutocompleteMatch> again = SearchFor(
        fixed ? typed : answer->fix, input, provider, template_urls);
    if (again) {
      list.Add(fnq::Row(Kind::kSearchAgain), *std::move(again));
    }
  }

  std::vector<AutocompleteMatch> shown;
  for (size_t i : fnq::Order(list.rows, meant)) {
    AutocompleteMatch& match = list.matches[i];
    if (shown.empty()) {
      // What Enter opens. Only an address is completed in the field.
      match.allowed_to_be_default_match = true;
      if (list.rows[i].kind != Kind::kAddress) {
        match.inline_autocompletion.clear();
      }
    }
    shown.push_back(std::move(match));
  }
  *matches = std::move(shown);
}
