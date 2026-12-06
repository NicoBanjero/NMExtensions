const mangayomiSources = [{
    "name": "Asura Scans",
    "lang": "en",
    "baseUrl": "https://asurascans.com",
    "apiUrl": "https://api.asurascans.com",
    "iconUrl": "https://asurascans.com/images/logo.webp",
    "typeSource": "single",
    "itemType": 2,
    "isNsfw": false,
    "version": "0.1.0",
    "pkgPath": "",
    "notes": "Complete rework for better performance and readability. (back-end)!!!"
}];

const DefaultPageSize = 20;
const SearchPageSize = 100;
const MonthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DayMs = 86400000;
const UnitMs = { s: 1000, m: 60000, h: 3600000, d: DayMs, w: 7 * DayMs, mo: 30 * DayMs, y: 365 * DayMs };
const UnitLimit = { s: 59, m: 59, h: 23, d: 6, w: 4, mo: 11, y: 99 };
const PhraseMs = { "just now": 0, "yesterday": DayMs, "last week": 7 * DayMs };
const StatusCodes = { ongoing: 0, completed: 1, hiatus: 2, dropped: 3, canceled: 3, cancelled: 3 };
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
const ThoughtPattern = /(^|[\s(\["“—–…-])(['‘](?=[^\s'‘’])(?:[^'‘’]|['’](?=[A-Za-zÀ-ÿ]))*?[^\s'‘’]['’])(?![A-Za-zÀ-ÿ0-9])/g;
const BoldPattern = /(^|[^A-Za-zÀ-ÿ0-9*])\*\*(?=[^\s*])([^*]*?[^\s*])\*\*(?![A-Za-zÀ-ÿ0-9*])/g;
const ItalicPattern = /(^|[^A-Za-zÀ-ÿ0-9*])\*(?=[^\s*])([^*]*?[^\s*])\*(?![A-Za-zÀ-ÿ0-9*])/g;
const DatePattern = /(just now|yesterday|last week|(\d+)\s*(mo|[smhdwy])\s*ago|([A-Z][a-z]{2}) (\d{1,2}), (\d{4}))\s*$/;
const Pref = (Key) => new SharedPreferences().get(Key);
const EscapeHtml = (Value) => Value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

class DefaultExtension extends MProvider {
    get site() {
        return this.source.baseUrl.replace(/\/+$/, "").replace(/\/novels$/, "");
    }

    get api() {
        return this.source.apiUrl.replace(/\/+$/, "") + "/api/novel-series";
    }

    get supportsLatest() {
        return true;
    }

    getHeaders(Url) {
        return { "Referer": this.site + "/" };
    }

    // The app can read UTF-8 as Latin-1, which garbles quotes and accents. Looks straight out of the matrix otherwise.
    fixEncoding(Text) {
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

    async getText(Url) {
        return this.fixEncoding((await new Client().get(Url, this.getHeaders(Url))).body);
    }

    async fetchList(SortOrder, Genre, Offset, Limit, Term) {
        const Query = (Genre ? "genres=" + encodeURIComponent(Genre) + "&" : "") + "sort=" + SortOrder + "&limit=" + Limit + "&offset=" + Offset + (Term ? "&search=" + encodeURIComponent(Term) : "");
        const Novels = JSON.parse(await this.getText(this.api + "?" + Query)).data;
        if (!Array.isArray(Novels)) throw new Error("The novel list was not in the expected format");
        return Novels;
    }

    toEntry(Novel) {
        return { name: Novel.title, link: this.site + "/novels/" + Novel.slug, imageUrl: Novel.cover_url || this.site + "/images/logo.webp" };
    }

    async listPage(SortOrder, PageNumber) {
        const PageSize = parseInt(Pref("page_size"), 10) || DefaultPageSize;
        const Novels = await this.fetchList(SortOrder, "", (PageNumber - 1) * PageSize, PageSize);
        return { list: Novels.map((Novel) => this.toEntry(Novel)), hasNextPage: Novels.length === PageSize };
    }

    getPopular(PageNumber) {
        return this.listPage("popular", PageNumber);
    }

    getLatestUpdates(PageNumber) {
        return this.listPage("update", PageNumber);
    }

    async search(Query, PageNumber, Filters) {
        const Find = (Type) => (Filters || []).find((Filter) => Filter.type === Type);
        const Chosen = (Type) => { const Filter = Find(Type); return Filter ? Filter.values[Filter.state].value : ""; };
        const GenreGroup = Find("genres");
        const Genre = GenreGroup ? GenreGroup.state.filter((Box) => Box.state).map((Box) => Box.value).join(",") : "";
        const Status = Chosen("status");
        const SortOrder = Chosen("sort");
        const MinimumChapters = parseInt((Find("min_chapters") || {}).state, 10) || 0;

        const LoadAll = async (Term) => {
            const Novels = new Map();
            for (let PageIndex = 0; PageIndex < 20; PageIndex++) {
                const Batch = await this.fetchList("update", Genre, PageIndex * SearchPageSize, SearchPageSize, Term);
                const Before = Novels.size;
                Batch.forEach((Novel) => Novels.set(Novel.slug, Novel));
                if (Batch.length < SearchPageSize || Novels.size === Before) break;
            }
            return [...Novels.values()];
        };

        // The site searches by itself; if it finds nothing, match titles here instead.
        const Term = Query.trim();
        let Found = await LoadAll(Term);
        if (Term && !Found.length) {
            const Normalize = (Value) => (Value || "").toLowerCase().replace(/[’']/g, "");
            Found = (await LoadAll("")).filter((Novel) =>
                Normalize(Novel.title).includes(Normalize(Term)) || Normalize(Novel.alternative_titles).includes(Normalize(Term)));
        }
        const Results = Found.filter((Novel) =>
            (!Status || (Novel.status || "").toLowerCase() === Status) && (Novel.chapter_count || 0) >= MinimumChapters);

        const ByTitle = (First, Second) => First.title.localeCompare(Second.title);
        if (SortOrder === "az") Results.sort(ByTitle);
        else if (SortOrder === "za") Results.sort((First, Second) => ByTitle(Second, First));
        else if (SortOrder !== "update") Results.sort((First, Second) => (Second[SortOrder] || 0) - (First[SortOrder] || 0) || ByTitle(First, Second));

        return { list: Results.map((Novel) => this.toEntry(Novel)), hasNextPage: false };
    }

    // Splits a trailing date off a chapter title and returns [title, timestamp].
    // A title ending in a number can be glued to the date ("Resolve 3" + "14h"),
    // so digits beyond what the unit allows go back to the title.
    splitDate(Text) {
        const Match = Text.match(DatePattern);
        if (!Match) return [Text, null];
        let Title = Text.slice(0, Match.index);
        if (Match[4]) return [Title, String(Date.UTC(+Match[6], MonthNames.indexOf(Match[4]), +Match[5]))];
        let Age = PhraseMs[Match[1]];
        if (Match[2]) {
            let Cut = 0;
            while (Cut < Match[2].length - 1 && +Match[2].slice(Cut) > UnitLimit[Match[3]]) Cut++;
            Title += Match[2].slice(0, Cut);
            Age = +Match[2].slice(Cut) * UnitMs[Match[3]];
        }
        return [Title, String(Date.now() - Age)];
    }

    // The site adds a code such as -ce13e3a9 to novel addresses; saved links leave it out. Otherwise updating gets broken... 
    removeSiteCode(Path) {
        return Path.replace(/-[0-9a-f]{8}(?=\/|$)/, "");
    }

    async getDetail(Url) {
        const Path = this.removeSiteCode((Url || "").trim().replace(/^https?:\/\/[^/]+/, "").replace(/[?#].*$/, "").replace(/\/$/, ""));
        if (!/^\/novels\/[^/]+$/.test(Path)) throw new Error('Not a novel URL: "' + Url + '"');
        const LoadPage = async (PagePath) => new Document(await this.getText(this.site + PagePath));
        const ChapterLinks = (Page) => Page.select('a[href*="/chapter/"]').map((Link) => [(Link.attr("href") || "").replace(/^https?:\/\/[^/]+/, ""), Link]);

        let Page = await LoadPage(Path);
        // The address without the code can lag behind, so use the one the chapter links point to.
        const CurrentPath = ChapterLinks(Page)
            .map(([Href]) => Href.split("/chapter/")[0])
            .find((Candidate) => Candidate !== Path && this.removeSiteCode(Candidate) === Path);
        if (CurrentPath) Page = await LoadPage(CurrentPath);

        const Meta = (Property) => (Page.selectFirst('meta[property="' + Property + '"]') || { attr: () => "" }).attr("content") || "";
        const Genres = [...new Set(Page.select('a[href*="genres="]').map((Link) => this.squash(Link.text)).filter(Boolean))];
        const AuthorLink = Page.selectFirst('a[href*="author="]');
        const Body = Page.selectFirst("body");
        const StatusMatch = (Body ? Body.text : "").match(/Status\s*(ongoing|completed|hiatus|dropped|cancell?ed)/i);

        const Chapters = new Map();
        for (const [Href, Link] of ChapterLinks(Page)) {
            const ChapterPath = this.removeSiteCode(Href);
            const Text = this.squash(Link.text);
            if (!ChapterPath.startsWith(Path + "/chapter/") || Chapters.has(ChapterPath) || !/^Chapter\s*\d/.test(Text)) continue;
            const ChapterNumber = ChapterPath.split("/chapter/")[1].replace(/[/?#].*$/, "");
            const Rest = Text.replace(/^Chapter\s*/, "");
            const HasNumber = new RegExp("^" + ChapterNumber.replace(/\./g, "\\.") + "(?![\\d.]*\\d)").test(Rest);
            const [Title, Uploaded] = this.splitDate(HasNumber ? Rest.slice(ChapterNumber.length) : Rest);
            const Name = "Chapter " + (HasNumber ? (ChapterNumber + " " + Title.trim()).trim() : Title.trim() || ChapterNumber);
            Chapters.set(ChapterPath, { name: Name, url: this.site + ChapterPath, ...(Uploaded && { dateUpload: Uploaded }), Order: parseFloat(ChapterNumber) || 0 });
        }

        return {
            link: this.site + Path,
            name: Meta("og:title").replace(/ - Asura Scans$/, ""),
            imageUrl: Meta("og:image") || this.site + "/images/logo.webp",
            description: Meta("og:description"),
            author: AuthorLink ? this.squash(AuthorLink.text) : "",
            status: StatusMatch ? StatusCodes[StatusMatch[1].toLowerCase()] : 5,
            genre: Genres,
            chapters: [...Chapters.values()].sort((First, Second) => Second.Order - First.Order)
                .map(({ Order, ...Chapter }) => Chapter)
        };
    }

    async getWebViewToken() {
        try {
            return (await evaluateJavascriptViaWebview("https://asurascans.com/", {}, [ReadTokenScript], 20)) || "";
        } catch (Failure) {
            return "";
        }
    }

    getSavedToken() {
        return (Pref("auth_token") || "").trim().replace(/^(authorization:\s*)?(bearer\s+)?/i, "");
    }

    async fetchChapter(Url, Token) {
        const Parts = this.removeSiteCode(Url).match(/\/novels\/([^/?#]+)\/chapter\/([^/?#]+)/);
        if (!Parts) return null;
        const Headers = this.getHeaders(Url);
        // The token is only ever sent to the Asura API.
        if (Token && /^https:\/\/api\.asurascans\.com\//.test(this.api)) Headers["Authorization"] = "Bearer " + Token;
        try {
            const Response = await new Client().get(this.api + "/" + Parts[1] + "/chapter/" + Parts[2], Headers);
            const Json = JSON.parse(this.fixEncoding(Response.body));
            return Json.data || Json;
        } catch (Failure) {
            return null;
        }
    }

    // Returns [open, close] tags for the chosen Bold / Italic selection, or null for none.
    readStyle(Key, Fallback) {
        let Chosen = Pref(Key);
        if (typeof Chosen === "string") {
            try { Chosen = JSON.parse(Chosen); } catch (Failure) { Chosen = null; }
        }
        if (!Array.isArray(Chosen)) Chosen = Fallback;
        const Tags = ["bold", "italic"].filter((Style) => Chosen.includes(Style)).map((Style) => Style[0]);
        return Tags.length ? [Tags.map((Tag) => "<" + Tag + ">").join(""), Tags.reverse().map((Tag) => "</" + Tag + ">").join("")] : null;
    }

    applyStyle(Style, Html) {
        return Style ? Style[0] + Html + Style[1] : Html;
    }

    simplifyText(Text) {
        return Text
            .replace(/&ast;|&#0*42;|&#x0*2a;/gi, "*").replace(/[＊∗⁎✱]/g, "*")
            .replace(/&hellip;|&#0*8230;|&#x0*2026;|…/gi, "...")
            .replace(/&quot;|&#0*34;|&#x0*22;/gi, '"')
            .replace(/&ldquo;|&#0*8220;|&#x0*201c;/gi, "“")
            .replace(/&rdquo;|&#0*8221;|&#x0*201d;/gi, "”")
            .replace(/&nbsp;| /gi, " ");
    }

    getSceneBreaks() {
        const Text = String(Pref("scene_breaks") || "").trim() || "***";
        return Text.split(",").map((Marker) => this.simplifyText(Marker).replace(/\s/g, "")).filter(Boolean);
    }

    // A marker such as *** or ... also matches longer runs of the same character.
    isSceneBreak(Plain, Markers) {
        Plain = Plain.replace(/\\/g, "");
        return /^[*_~=#•·◆◇✦✧-]+$/.test(Plain) || Markers.some((Marker) =>
            Plain === Marker || (new Set(Marker).size === 1 && Plain.length >= Marker.length && [...Plain].every((Character) => Character === Marker[0])));
    }

    // Formats asterisks and quoted thoughts in the text only, never inside tags.
    italicizeThoughts(Html, EffectsStyle, ThoughtStyle) {
        return Html.replace(/&#0*39;|&#x0*27;|&apos;/gi, "'")
            .replace(/&#0*42;|&#x0*2a;|&ast;/gi, "*")
            .split(/(<[^>]*>)/)
            .map((Part) => Part.startsWith("<") ? Part : Part
                .replace(BoldPattern, "$1<b>$2</b>")
                .replace(ItalicPattern, (Match, Before, Words) =>
                    Before + this.applyStyle(Words === Words.toUpperCase() && /[A-Z].*[A-Z]/.test(Words) ? EffectsStyle : ThoughtStyle, Words))
                .split(/(<[^>]*>)/)
                .map((Piece) => Piece.replace(ThoughtPattern, (Match, Before, Words) => Before + this.applyStyle(ThoughtStyle, Words)))
                .join(""))
            .join("");
    }

    async getHtmlContent(Name, Url) {
        let Chapter = await this.fetchChapter(Url, "");
        let Token = "";
        if (Chapter && Chapter.is_locked && !Chapter.content_html) {
            for (const GetToken of [() => this.getWebViewToken(), () => this.getSavedToken()]) {
                Token = await GetToken();
                if (!Token) continue;
                Chapter = await this.fetchChapter(Url, Token);
                if (Chapter && Chapter.content_html) break;
            }
        }

        if (Chapter && Chapter.content_html) {
            const SavedGap = parseInt(Pref("paragraph_gap"), 10);
            const Gap = "<br>".repeat(SavedGap >= 0 ? SavedGap : 1);
            const SceneBreaks = this.getSceneBreaks();
            const QuoteStyle = this.readStyle("quote_format", []);
            const BracketStyle = this.readStyle("bracket_quote_format", []);
            const EffectsStyle = this.readStyle("effects_format", ["bold"]);
            const ThoughtStyle = this.readStyle("thought_format", ["italic"]);

            // drops the "=====" lines the site puts under titles. It looked disgusting it had to go ngl..
            const Cleaned = Chapter.content_html
                .replace(/<(p|h[1-6]|div)\b[^>]*>(\s*<[^>]+>)*\s*={3,}\s*(<[^>]+>\s*)*<\/\1>/gi, "")
                .replace(/={3,}/g, "");
            const Content = Cleaned.replace(/(<p\b[^>]*>)([\s\S]*?)(<\/p>)/gi, (Paragraph, Open, Inner, Close) => {
                const Plain = this.simplifyText(Inner.replace(/<[^>]*>/g, "")).trim();
                // not a <p>: the reader's own paragraph alignment would override extensions custom.
                if (this.isSceneBreak(Plain.replace(/\s/g, ""), SceneBreaks)) return '<center style="text-align: center; color: #888888; font-size: 1.3em;">* * *</center>';
                if (BracketStyle && /^\[\s*["“][^"“”]*["”]\s*\]$/.test(Plain)) return Open + this.applyStyle(BracketStyle, Inner) + Close;
                if (QuoteStyle && /^["“][^"“”]*["”]$/.test(Plain)) return Open + this.applyStyle(QuoteStyle, Inner) + Close;
                return Paragraph;
            });

            const Title = this.squash(String(Chapter.title || Chapter.chapter_title || Chapter.name || "")).replace(/^chapter\s*[\d.]+\s*[-:–—.]*\s*/i, "");
            const Heading = Title && !/^[\d.]+$/.test(Title) ? '<p style="font-size: 1.3em;"><b>' + EscapeHtml(Title) + "</b></p>" : "";
            return Heading + this.italicizeThoughts(Content, EffectsStyle, ThoughtStyle).replace(/<\/(p|center)>/gi, "$&" + Gap);
        }
        if (Chapter && Chapter.is_locked) {
            return Token
                ? "<p>The site says this chapter is locked for your login. Log in again in the app's WebView, and check that your subscription is active.</p>"
                : "<p>This chapter is locked. If your subscription includes it, log in to Asura in the app's WebView, then reload this chapter.</p>";
        }
        return "<p>Could not load this chapter. Try again, or open it on the website.</p>";
    }

    cleanHtmlContent(Html) {
        return Html;
    }

    getFilterList() {
        const Select = (Type, Name, Options) => ({
            type_name: "SelectFilter", type: Type, name: Name, state: 0,
            values: Options.map(([Label, Value]) => ({ type_name: "SelectOption", name: Label, value: Value }))
        });
        const Genres = [
            ["Action", "Action"], ["Adventure", "Adventure"], ["Comedy", "Comedy"], ["Crazy MC", "crazy-mc"],
            ["Dark Fantasy", "dark-fantasy"], ["Fantasy", "Fantasy"], ["Martial Arts", "martial-arts"], ["Murim", "Murim"],
            ["Mystery", "Mystery"], ["Psychological", "Psychological"], ["Revenge", "Revenge"], ["Romance", "Romance"],
            ["Supernatural", "Supernatural"]
        ];
        return [
            {
                type_name: "GroupFilter", type: "genres", name: "Genres",
                state: Genres.map(([Label, Value]) => ({ type_name: "CheckBox", type: "genre", name: Label, value: Value, state: false }))
            },
            Select("status", "Status", [["All", ""], ["Ongoing", "ongoing"], ["Completed", "completed"], ["Hiatus", "hiatus"], ["Dropped", "dropped"]]),
            { type_name: "TextFilter", type: "min_chapters", name: "Minimum Chapters", state: "" },
            Select("sort", "Sort By", [
                ["Latest Update", "update"], ["Title A-Z", "az"], ["Title Z-A", "za"], ["Highest Rated", "rating"],
                ["Most Chapters", "chapter_count"], ["Most Bookmarks", "bookmarks"]
            ])
        ];
    }

    getSourcePreferences() {
        const Choice = (Key, Title, Summary, Values) => ({
            key: Key,
            multiSelectListPreference: { title: Title, summary: Summary, entries: ["Bold", "Italic"], entryValues: ["bold", "italic"], values: Values }
        });
        const Text = (Key, Title, Summary, Dialog, Value) => ({
            key: Key,
            editTextPreference: { title: Title, summary: Summary, value: Value, dialogTitle: Title, dialogMessage: Dialog }
        });
        const List = (Key, Title, Summary, Entries, Values) => ({
            key: Key,
            listPreference: { title: Title, summary: Summary, valueIndex: 1, entries: Entries, entryValues: Values }
        });
        return [ // You can't tell me that this isnt nicer to look at than the previous versions..
            List("page_size", "Page Size", "Novels loaded at a time in Popular and Latest.", ["10", "20", "40", "60"], ["10", "20", "40", "60"]),
            List("paragraph_gap", "Paragraph Gap", "Extra space between paragraphs.", ["None", "Normal", "Large", "Extra Large"], ["0", "1", "2", "3"]),
            Text("scene_breaks", "Scene Break Markers", "Lines that count as a scene break, separated by commas. Example: ***, ...",
                "A line made only of one of these is shown centered and grayed out. Separate with commas.", "***"),
            Choice("effects_format", "Effects Text Style", "Sounds in capitals between asterisks, like *BOOM*.", ["bold", "italic"]),
            Choice("thought_format", "Thought Text Style", "Thoughts written as 'like this' or *like this*.", ["italic"]),
            Choice("quote_format", "Standalone Quote Style", "Lines that are only a quote, with no text before or after.", []),
            Choice("bracket_quote_format", "Bracketed Quote Style", "Lines that are only a quote inside brackets.", []),
            Text("auth_token", "Asura Login Token", "Optional. For Premium users to unlock Locked chapters manually.", "Paste the Authorization value.", "")
        ];
    }
}
