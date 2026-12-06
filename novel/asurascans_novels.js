const mangayomiSources = [{
    "name": "Asura Scans",
    "lang": "en",
    "baseUrl": "https://asurascans.com",
    "apiUrl": "https://api.asurascans.com",
    "iconUrl": "https://asurascans.com/images/logo.webp",
    "typeSource": "single",
    "itemType": 2,
    "isNsfw": false,
    "version": "0.0.31",
    "pkgPath": "",
    "notes": "Edge-case fixes.. bugs, ugh"
}];

// The page size the site itself uses.
const DefaultPageSize = 20;
const MonthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// Runs inside a hidden WebView on asurascans.com. It reads the login you made in
// the app's WebView, waiting a while for the site to renew an expired token.
const ReadTokenScript = `(function () {
    if (location.protocol !== "https:" || !/(^|\\.)asurascans\\.com$/.test(location.hostname)) return;
    var Tries = 0;
    function IsFresh(Token) {
        try {
            var Payload = JSON.parse(atob(Token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
            return !Payload.exp || Payload.exp * 1000 > Date.now() + 30000;
        } catch (Failure) {
            return false;
        }
    }
    function Check() {
        var Match = document.cookie.match(/(?:^|; )access_token=([^;]*)/);
        var Found = [Match && decodeURIComponent(Match[1]), localStorage.getItem("access_token")];
        var Token = Found.filter(function (Value) { return Value && IsFresh(Value); })[0];
        if (Token || ++Tries >= 20) {
            window.flutter_inappwebview.callHandler("setResponse", Token || "");
        } else {
            setTimeout(Check, 500);
        }
    }
    Check();
})();`;
// A 'thought': an opening quote after a space or similar, up to a closing quote
// that is not followed by a letter. This leaves apostrophes (don't) alone.
const ThoughtPattern = /(^|[\s(\["“—–…-])(['‘](?=[^\s'‘’])(?:[^'‘’]|['’](?=[A-Za-zÀ-ÿ]))*?[^\s'‘’]['’])(?![A-Za-zÀ-ÿ0-9])/g;
// The site writes **bold** and *italic* with asterisks. Asterisks inside words
// (f*ck) or standing alone (* * *) are left as they are.
const BoldPattern = /(^|[^A-Za-zÀ-ÿ0-9*])\*\*(?=[^\s*])([^*]*?[^\s*])\*\*(?![A-Za-zÀ-ÿ0-9*])/g;
const ItalicPattern = /(^|[^A-Za-zÀ-ÿ0-9*])\*(?=[^\s*])([^*]*?[^\s*])\*(?![A-Za-zÀ-ÿ0-9*])/g;
const TrailingDatePattern = /(just now|yesterday|last week|\d+\s*(?:mo|[smhdwy])\s*ago|[A-Z][a-z]{2} \d{1,2}, \d{4})\s*$/;

class DefaultExtension extends MProvider {
    // Both addresses come from the source's Base URL and API URL settings.
    get site() {
        return this.source.baseUrl.replace(/\/+$/, "").replace(/\/novels$/, "");
    }

    get api() {
        return this.source.apiUrl.replace(/\/+$/, "") + "/api/novel-series";
    }

    getHeaders(Url) {
        return { "Referer": this.site + "/" };
    }

    get supportsLatest() {
        return true;
    }

    // The app can read UTF-8 pages as Latin-1, which garbles quotes, dashes
    // and accented letters. This turns such text back into UTF-8.
    fixEncoding(Text) {
        // Characters above 255 mean the text was already decoded correctly.
        if (/[^\x00-\xff]/.test(Text)) return Text;
        try {
            return decodeURIComponent(Text.replace(/%/g, "%25").replace(/[\x80-\xff]/g,
                (Character) => "%" + Character.charCodeAt(0).toString(16)));
        } catch (Failure) {
            return Text;
        }
    }

    squash(Text) {
        return (Text || "").replace(/\s+/g, " ").trim();
    }

    // One page of the site's novel list. Needs no login.
    async fetchList(SortOrder, Genre, Offset, Limit) {
        const QueryString = (Genre ? "genres=" + encodeURIComponent(Genre) + "&" : "") +
            "sort=" + SortOrder + "&limit=" + Limit + "&offset=" + Offset;
        const Response = await new Client().get(this.api + "?" + QueryString, this.getHeaders(this.api));
        const Novels = JSON.parse(this.fixEncoding(Response.body)).data;
        if (!Array.isArray(Novels)) throw new Error("The novel list was not in the expected format");
        return Novels;
    }

    toEntry(Novel) {
        return {
            name: Novel.title,
            link: this.site + "/novels/" + Novel.slug,
            imageUrl: Novel.cover_url || this.site + "/images/logo.webp"
        };
    }

    async listPage(SortOrder, PageNumber) {
        // Popular and Latest use the page size chosen in the settings.
        const PageSize = parseInt(new SharedPreferences().get("page_size"), 10) || DefaultPageSize;
        const PageNovels = await this.fetchList(SortOrder, "", (PageNumber - 1) * PageSize, PageSize);
        return { list: PageNovels.map((Novel) => this.toEntry(Novel)), hasNextPage: PageNovels.length === PageSize };
    }

    async getPopular(PageNumber) {
        return this.listPage("popular", PageNumber);
    }

    async getLatestUpdates(PageNumber) {
        return this.listPage("update", PageNumber);
    }

    // Reads every page for the chosen genre, then matches titles and sorts here.
    async search(Query, PageNumber, Filters) {
        const FindFilter = (Type) => (Filters || []).find((Filter) => Filter.type === Type);
        const ChosenValue = (Type) => {
            const Filter = FindFilter(Type);
            return Filter ? Filter.values[Filter.state].value : "";
        };
        // The site takes several genres as one comma-separated value.
        const GenreGroup = FindFilter("genres");
        const Genre = GenreGroup ? GenreGroup.state.filter((GenreName) => GenreName.state).map((GenreName) => GenreName.value).join(",") : "";
        const Status = ChosenValue("status");
        const SortOrder = ChosenValue("sort");
        const MinimumFilter = FindFilter("min_chapters");
        const MinimumChapters = parseInt(MinimumFilter && MinimumFilter.state, 10) || 0;

        const SeenSlugs = {};
        const AllNovels = [];
        for (let PageIndex = 0; PageIndex < 50; PageIndex++) {
            const PageNovels = await this.fetchList("update", Genre, PageIndex * DefaultPageSize, DefaultPageSize);
            const NewNovels = PageNovels.filter((Novel) => !SeenSlugs[Novel.slug]);
            for (const Novel of NewNovels) {
                SeenSlugs[Novel.slug] = true;
                AllNovels.push(Novel);
            }
            if (PageNovels.length < DefaultPageSize || !NewNovels.length) break;
        }

        const Normalize = (Value) => (Value || "").toLowerCase().replace(/[’']/g, "");
        const SearchText = Normalize(Query.trim());
        const Results = AllNovels.filter((Novel) =>
            (!Status || (Novel.status || "").toLowerCase() === Status) &&
            (Novel.chapter_count || 0) >= MinimumChapters &&
            (Normalize(Novel.title).includes(SearchText) || Normalize(Novel.alternative_titles).includes(SearchText)));

        const CompareTitles = (First, Second) => First.title.localeCompare(Second.title);
        const NumberField = { rating: "rating", chapter_count: "chapter_count", bookmarks: "bookmarks" }[SortOrder];
        if (SortOrder === "az") Results.sort(CompareTitles);
        if (SortOrder === "za") Results.sort((First, Second) => CompareTitles(Second, First));
        if (NumberField) Results.sort((First, Second) => (Second[NumberField] || 0) - (First[NumberField] || 0) || CompareTitles(First, Second));

        return { list: Results.map((Novel) => this.toEntry(Novel)), hasNextPage: false };
    }

    toTimestamp(Text) {
        if (!Text) return null;
        const FullDate = Text.match(/^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/);
        if (FullDate) return String(Date.UTC(+FullDate[3], MonthNames.indexOf(FullDate[1]), +FullDate[2]));
        const DayMs = 86400000;
        if (Text === "just now") return String(Date.now());
        if (Text === "yesterday") return String(Date.now() - DayMs);
        if (Text === "last week") return String(Date.now() - 7 * DayMs);
        const RelativeDate = Text.match(/^(\d+)\s*(mo|[smhdwy])/);
        if (!RelativeDate) return null;
        const UnitMs = { s: 1000, m: 60000, h: 3600000, d: DayMs, w: 7 * DayMs, mo: 30 * DayMs, y: 365 * DayMs };
        return String(Date.now() - +RelativeDate[1] * UnitMs[RelativeDate[2]]);
    }

    // The site adds a code such as -ce13e3a9 to novel addresses, and it may
    // change. Saved links leave it out, so reading progress stays matched.
    removeSiteCode(Path) {
        return Path.replace(/-[0-9a-f]{8}(?=\/|$)/, "");
    }

    async getDetail(Url) {
        const RequestedPath = (Url || "").trim()
            .replace(/^https?:\/\/[^/]+/, "")
            .replace(/[?#].*$/, "")
            .replace(/\/$/, "");
        const Path = this.removeSiteCode(RequestedPath);
        if (!/^\/novels\/[^/]+$/.test(Path)) throw new Error('Not a novel URL: "' + Url + '"');
        const LoadPage = async (PagePath) => {
            const Response = await new Client().get(this.site + PagePath, this.getHeaders(this.site));
            return new Document(this.fixEncoding(Response.body));
        };
        const GetChapterPath = (Link) => (Link.attr("href") || "").replace(/^https?:\/\/[^/]+/, "");
        let PageDocument = await LoadPage(Path);
        // If the chapter links use a newer address, load that page: it is the
        // current one, while the address without the code can lag behind.
        const CurrentPath = PageDocument.select('a[href*="/chapter/"]')
            .map((Link) => GetChapterPath(Link).split("/chapter/")[0])
            .find((Candidate) => Candidate !== Path && this.removeSiteCode(Candidate) === Path);
        if (CurrentPath) PageDocument = await LoadPage(CurrentPath);
        const GetMetaContent = (Property) => {
            const Element = PageDocument.selectFirst('meta[property="' + Property + '"]');
            return Element ? Element.attr("content") || "" : "";
        };

        const Genres = [];
        for (const Link of PageDocument.select('a[href*="genres="]')) {
            const GenreName = this.squash(Link.text);
            if (GenreName && !Genres.includes(GenreName)) Genres.push(GenreName);
        }
        const AuthorLink = PageDocument.selectFirst('a[href*="author="]');

        const Body = PageDocument.selectFirst("body");
        const StatusMatch = (Body ? Body.text : "").match(/Status\s*(ongoing|completed|hiatus|dropped|cancell?ed)/i);
        const StatusCodes = { ongoing: 0, completed: 1, hiatus: 2, dropped: 3, canceled: 3, cancelled: 3 };
        const Status = StatusMatch ? StatusCodes[StatusMatch[1].toLowerCase()] : 5;

        const SeenSlugs = {};
        const Chapters = [];
        for (const Link of PageDocument.select('a[href*="/chapter/"]')) {
            const ChapterPath = this.removeSiteCode(GetChapterPath(Link));
            if (!ChapterPath.startsWith(Path + "/chapter/") || SeenSlugs[ChapterPath]) continue;
            let Text = this.squash(Link.text);
            // Skips the "First Chapter" and "Latest Chapter" buttons.
            if (!/^Chapter\s*\d/.test(Text)) continue;
            SeenSlugs[ChapterPath] = true;
            // Take the number from the address and cut it off before looking
            // for the date, which can be glued to it on untitled chapters.
            const ChapterNumber = ChapterPath.split("/chapter/")[1].replace(/[/?#].*$/, "");
            const Prefix = Text.match(new RegExp("^Chapter\\s*" + ChapterNumber.replace(/\./g, "\\.") + "(?![\\d.]*\\d)"));
            let Remainder = Prefix ? Text.slice(Prefix[0].length) : Text.replace(/^Chapter\s*/, "");
            const DateMatch = Remainder.match(TrailingDatePattern);
            let DateText = DateMatch && DateMatch[1];
            if (DateMatch) {
                Remainder = Remainder.slice(0, DateMatch.index);
                // A title ending in a number can be glued to the date ("Resolve 3" + "14h").
                // Hours, days, weeks and months have limits, so the extra digits go back to the title.
                const Relative = DateText.match(/^(\d+)\s*(mo|[smhdwy])\s*ago$/);
                const Limit = Relative && { s: 59, m: 59, h: 23, d: 6, w: 4, mo: 11, y: 99 }[Relative[2]];
                if (Relative && +Relative[1] > Limit) {
                    let Cut = 1;
                    while (Cut < Relative[1].length && +Relative[1].slice(Cut) > Limit) Cut++;
                    Remainder += Relative[1].slice(0, Cut);
                    DateText = Relative[1].slice(Cut) + Relative[2] + " ago";
                }
            }
            Remainder = Remainder.trim();
            Text = "Chapter " + (Prefix ? ChapterNumber + (Remainder ? " " + Remainder : "") : Remainder || ChapterNumber);
            const Chapter = { name: Text, url: this.site + ChapterPath };
            const Timestamp = this.toTimestamp(DateText);
            if (Timestamp) Chapter.dateUpload = Timestamp;
            Chapters.push(Chapter);
        }
        const GetNumber = (Entry) => parseFloat(Entry.url.split("/chapter/")[1]) || 0;
        Chapters.sort((Link, Other) => GetNumber(Other) - GetNumber(Link));

        return {
            link: this.site + Path,
            name: GetMetaContent("og:title").replace(/ - Asura Scans$/, ""),
            imageUrl: GetMetaContent("og:image") || this.site + "/images/logo.webp",
            description: GetMetaContent("og:description"),
            author: AuthorLink ? this.squash(AuthorLink.text) : "",
            status: Status,
            genre: Genres,
            chapters: Chapters
        };
    }

    // Your current token from the app's WebView login, or "" if there is none.
    async getWebViewToken() {
        try {
            return (await evaluateJavascriptViaWebview("https://asurascans.com/", {}, [ReadTokenScript], 20)) || "";
        } catch (Failure) {
            return "";
        }
    }

    // Optional fallback: a token typed into this source's settings.
    getSavedToken() {
        const SavedToken = new SharedPreferences().get("auth_token") || "";
        return SavedToken.trim().replace(/^(authorization:\s*)?(bearer\s+)?/i, "");
    }

    // The site decides what your account may open. Returns null on failure.
    async fetchChapter(Url, Token) {
        const UrlParts = this.removeSiteCode(Url).match(/\/novels\/([^/?#]+)\/chapter\/([^/?#]+)/);
        if (!UrlParts) return null;
        const Headers = this.getHeaders(Url);
        // The token is only ever sent to the Asura API.
        if (Token && /^https:\/\/api\.asurascans\.com\//.test(this.api)) Headers["Authorization"] = "Bearer " + Token;
        const Response = await new Client().get(this.api + "/" + UrlParts[1] + "/chapter/" + UrlParts[2], Headers);
        try {
            const Json = JSON.parse(this.fixEncoding(Response.body));
            return Json.data || Json;
        } catch (Failure) {
            return null;
        }
    }

    // Reads a Bold / Italic selector and returns "none", "bold", "italic" or "bolditalic".
    // Anything that cannot be read gives the fallback.
    readStyle(Key, Fallback) {
        let Chosen = new SharedPreferences().get(Key);
        if (typeof Chosen === "string") {
            try { Chosen = JSON.parse(Chosen); } catch (Failure) { Chosen = null; }
        }
        if (!Array.isArray(Chosen)) return Fallback;
        const Bold = Chosen.includes("bold");
        const Italic = Chosen.includes("italic");
        return Bold && Italic ? "bolditalic" : Bold ? "bold" : Italic ? "italic" : "none";
    }

    // Wraps text in bold and/or italic tags, or leaves it as it is.
    applyStyle(Style, Html) {
        if (Style === "bolditalic") return "<b><i>" + Html + "</i></b>";
        if (Style === "bold") return "<b>" + Html + "</b>";
        if (Style === "italic") return "<i>" + Html + "</i>";
        return Html;
    }

    // Turns look-alike characters into plain ones so they can be compared.
    simplifyText(Text) {
        return Text
            .replace(/&ast;|&#0*42;|&#x0*2a;/gi, "*").replace(/[＊∗⁎✱]/g, "*")
            .replace(/&hellip;|&#0*8230;|&#x0*2026;|…/gi, "...")
            .replace(/&quot;|&#0*34;|&#x0*22;/gi, '"')
            .replace(/&ldquo;|&rdquo;|&#0*822[01];|&#x0*201[cd];/gi, (Quote) => /l|c$|0$/i.test(Quote) && /ldquo|8220|201c/i.test(Quote) ? "“" : "”")
            .replace(/&nbsp;|\u00a0/gi, " ");
    }

    // The scene break markers you typed in the settings, as plain text.
    getSceneBreaks() {
        const Saved = new SharedPreferences().get("scene_breaks");
        const Text = Saved && String(Saved).trim() ? String(Saved) : "***";
        return Text.split(",").map((Marker) => this.simplifyText(Marker).replace(/\s/g, "")).filter(Boolean);
    }

    // A marker such as *** or ... also matches longer runs of the same character.
    isSceneBreak(Plain, Markers) {
        return Plain !== "" && Markers.some((Marker) =>
            Plain === Marker ||
            (new Set(Marker).size === 1 && Plain.length >= Marker.length && [...Plain].every((Character) => Character === Marker[0])));
    }

    // Formats asterisks and quoted thoughts in the text only, never inside tags.
    italicizeThoughts(Html, EffectsStyle, ThoughtStyle) {
        return Html.replace(/&#0*39;|&#x0*27;|&apos;/gi, "'")
            .replace(/&#0*42;|&#x0*2a;|&ast;/gi, "*")
            .split(/(<[^>]*>)/)
            .map((Part) => Part.startsWith("<") ? Part : Part
                .replace(BoldPattern, "$1<b>$2</b>")
                // All capitals, such as *BOOM*, is a sound: bold. Other text is italic.
                .replace(ItalicPattern, (Match, Before, Words) => {
                    const IsSound = Words === Words.toUpperCase() && /[A-Z].*[A-Z]/.test(Words);
                    return Before + (IsSound ? this.applyStyle(EffectsStyle, Words) : this.applyStyle(ThoughtStyle, Words));
                })
                // Quotes right after a new tag were already italicized above.
                .split(/(<[^>]*>)/)
                .map((Piece) => Piece.replace(ThoughtPattern, (Match, Before, Words) => Before + this.applyStyle(ThoughtStyle, Words)))
                .join(""))
            .join("");
    }

    async getHtmlContent(Name, Url) {
        const EscapeHtml = (Value) => Value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        let Chapter = await this.fetchChapter(Url, "");
        let Token = "";
        // Only locked chapters need your login.
        if (Chapter && Chapter.is_locked && !Chapter.content_html) {
            Token = await this.getWebViewToken();
            if (Token) Chapter = await this.fetchChapter(Url, Token);
            const SavedToken = this.getSavedToken();
            if (SavedToken && (!Token || (Chapter && Chapter.is_locked))) {
                Token = SavedToken;
                Chapter = await this.fetchChapter(Url, Token);
            }
        }
        if (Chapter && Chapter.content_html) {
            // Paragraph gap: adds the chosen number of blank lines after each paragraph.
            const SavedGap = parseInt(new SharedPreferences().get("paragraph_gap"), 10);
            const Gap = "<br>".repeat(SavedGap >= 0 ? SavedGap : 1);
            const SceneBreaks = this.getSceneBreaks();
            const QuoteStyle = this.readStyle("quote_format", "none");
            const BracketStyle = this.readStyle("bracket_quote_format", "none");
            const EffectsStyle = this.readStyle("effects_format", "bold");
            const ThoughtStyle = this.readStyle("thought_format", "italic");
            // Paragraph by paragraph: scene breaks, then lines that are only a quote.
            // Removes stray "=====" lines (the site's title underline) before anything else.
            const CleanHtml = Chapter.content_html
                .replace(/<(p|h[1-6]|div)\b[^>]*>(\s*<[^>]+>)*\s*={3,}\s*(<[^>]+>\s*)*<\/\1>/gi, "")
                .replace(/={3,}/g, "");
            const Content = CleanHtml.replace(/(<p\b[^>]*>)([\s\S]*?)(<\/p>)/gi, (Paragraph, Open, Inner, Close) => {
                const Spaced = this.simplifyText(Inner.replace(/<[^>]*>/g, "")).trim();
                if (this.isSceneBreak(Spaced.replace(/\s/g, ""), SceneBreaks)) {
                    // Not a <p>: the reader's own paragraph alignment would override ours.
                    return '<center style="text-align: center; color: #888888; font-size: 1.3em;">* * *</center>';
                }
                if (BracketStyle !== "none" && /^\[\s*["“][^"“”]*["”]\s*\]$/.test(Spaced)) {
                    return Open + this.applyStyle(BracketStyle, Inner) + Close;
                }
                // A line that is only one quote, with nothing before or after it.
                if (QuoteStyle !== "none" && /^["“][^"“”]*["”]$/.test(Spaced)) {
                    return Open + this.applyStyle(QuoteStyle, Inner) + Close;
                }
                return Paragraph;
            });
            // Chapter title only (never the novel name or just the number); nothing if untitled.
            const RawTitle = String(Chapter.title || Chapter.chapter_title || Chapter.name || "");
            const ChapterTitle = this.squash(RawTitle).replace(/^chapter\s*[\d.]+\s*[-:–—.]*\s*/i, "").trim();
            const Heading = ChapterTitle && !/^[\d.]+$/.test(ChapterTitle) ? '<p style="font-size: 1.3em;"><b>' + EscapeHtml(ChapterTitle) + "</b></p>" : "";
            return Heading + this.italicizeThoughts(Content, EffectsStyle, ThoughtStyle).replace(/<\/(p|center)>/gi, "$&" + Gap);
        }
        if (Chapter && Chapter.is_locked) {
            return Token
                ? "<p>The site says this chapter is locked for your login. Log in again in the app's WebView, and check that your subscription is active.</p>"
                : "<p>This chapter is locked. If your subscription includes it, log in to Asura in the app's WebView, then reload this chapter.</p>";
        }

        return "<p>Could not load this chapter. Try again, or open it on the website.</p>";
    }

    async cleanHtmlContent(Html) {
        return Html;
    }

    getFilterList() {
        const MakeSelect = (Type, Name, Options) => ({
            type_name: "SelectFilter", type: Type, name: Name, state: 0,
            values: Options.map((Option) => ({ type_name: "SelectOption", name: Option[0], value: Option[1] }))
        });
        return [
            {
                type_name: "GroupFilter", type: "genres", name: "Genres",
                state: [
                    ["Action", "Action"], ["Adventure", "Adventure"], ["Comedy", "Comedy"],
                    ["Crazy MC", "crazy-mc"], ["Dark Fantasy", "dark-fantasy"], ["Fantasy", "Fantasy"],
                    ["Martial Arts", "martial-arts"], ["Murim", "Murim"], ["Mystery", "Mystery"],
                    ["Psychological", "Psychological"], ["Revenge", "Revenge"], ["Romance", "Romance"],
                    ["Supernatural", "Supernatural"]
                ].map((Option) => ({ type_name: "CheckBox", type: "genre", name: Option[0], value: Option[1], state: false }))
            },
            MakeSelect("status", "Status", [
                ["All", ""], ["Ongoing", "ongoing"], ["Completed", "completed"],
                ["Hiatus", "hiatus"], ["Dropped", "dropped"]
            ]),
            { type_name: "TextFilter", type: "min_chapters", name: "Minimum Chapters", state: "" },
            MakeSelect("sort", "Sort By", [
                ["Latest Update", "update"], ["Title A-Z", "az"], ["Title Z-A", "za"], ["Highest Rated", "rating"],
                ["Most Chapters", "chapter_count"], ["Most Bookmarks", "bookmarks"]
            ])
        ];
    }

    getSourcePreferences() {
        return [{
            key: "page_size",
            listPreference: {
                title: "Page Size",
                summary: "Novels loaded at a time in Popular and Latest.",
                valueIndex: 1,
                entries: ["10", "20", "40", "60"],
                entryValues: ["10", "20", "40", "60"]
            }
        }, {
            key: "paragraph_gap",
            listPreference: {
                title: "Paragraph Gap",
                summary: "Extra space between paragraphs.",
                valueIndex: 1,
                entries: ["None", "Normal", "Large", "Extra Large"],
                entryValues: ["0", "1", "2", "3"]
            }
        }, {
            key: "scene_breaks",
            editTextPreference: {
                title: "Scene Break Markers",
                summary: "Lines that count as a scene break, separated by commas. Example: ***, ...",
                value: "***",
                dialogTitle: "Scene Break Markers",
                dialogMessage: "A line made only of one of these is shown centered and grayed out. Separate with commas."
            }
        }, {
            key: "effects_format",
            multiSelectListPreference: {
                title: "Effects Text Style",
                summary: "Sounds in capitals between asterisks, like *BOOM*.",
                entries: ["Bold", "Italic"],
                entryValues: ["bold", "italic"],
                values: ["bold"]
            }
        }, {
            key: "thought_format",
            multiSelectListPreference: {
                title: "Thought Text Style",
                summary: "Thoughts written as 'like this' or *like this*.",
                entries: ["Bold", "Italic"],
                entryValues: ["bold", "italic"],
                values: ["italic"]
            }
        }, {
            key: "quote_format",
            multiSelectListPreference: {
                title: "Standalone Quote Style",
                summary: "Lines that are only a quote, with no text before or after.",
                entries: ["Bold", "Italic"],
                entryValues: ["bold", "italic"],
                values: []
            }
        }, {
            key: "bracket_quote_format",
            multiSelectListPreference: {
                title: "Bracketed Quote Style",
                summary: "Lines that are only a quote inside brackets.",
                entries: ["Bold", "Italic"],
                entryValues: ["bold", "italic"],
                values: []
            }
        }, {
            key: "auth_token",
            editTextPreference: {
                title: "Asura Login Token",
                summary: "Optional. For Premium users to unlock Locked chapters manually.",
                value: "",
                dialogTitle: "Asura Login Token",
                dialogMessage: "Paste the Authorization value."
            }
        }];
    }
}
