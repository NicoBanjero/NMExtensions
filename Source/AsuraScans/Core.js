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
const DatePattern = /(just now|yesterday|last week|(\d+)\s*(mo|[smhdwy])\s*ago|([A-Z][a-z]{2}) (\d{1,2}), (\d{4}))\s*$/;
const Pref = (Key) => new SharedPreferences().get(Key);

class AsuraBase extends MProvider {
    get site() {
        return this.source.baseUrl.replace(/\/+$/, "").replace(/\/novels$/, "");
    }

    get api() {
        return this.source.apiUrl.replace(/\/+$/, "") + this.apiPath;
    }

    get supportsLatest() {
        return true;
    }

    getHeaders(Url) {
        return { "Referer": this.site + "/" };
    }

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
        return { name: Novel.title, link: this.site + "/" + this.section + "/" + Novel.slug, imageUrl: Novel.cover_url || Novel.cover || this.site + "/images/logo.webp" };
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

    // ugh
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

    // The site adds a code such as -ce13e3a9 to novel addresses; saved links leave it out. Otherwise refresh breaks.. headache.
    removeSiteCode(Path) {
        return Path.replace(/-[0-9a-f]{8}(?=\/|$)/, "");
    }

    async getDetail(Url) {
        const Path = this.removeSiteCode((Url || "").trim().replace(/^https?:\/\/[^/]+/, "").replace(/[?#].*$/, "").replace(/\/$/, ""));
        if (!new RegExp("^/" + this.section + "/[^/]+$").test(Path)) throw new Error('Not a ' + this.section + ' URL: "' + Url + '"');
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
            const HasNumber = Rest.startsWith(ChapterNumber);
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

    // Loads one API address as JSON. The token is only ever sent to the Asura API. <3
    async fetchJson(Url, Token) {
        const Headers = this.getHeaders(Url);
        if (Token && /^https:\/\/api\.asurascans\.com\//.test(Url)) Headers["Authorization"] = "Bearer " + Token;
        try {
            const Json = JSON.parse(this.fixEncoding((await new Client().get(Url, Headers)).body));
            return Json.data || Json;
        } catch (Failure) {
            return null;
        }
    }

    // Loads without login, if its locked it attempts using WebView then it fallbacks to the saved token.
    async loadUnlocked(Load, HasContent) {
        let Data = await Load("");
        let Token = "";
        if (Data && Data.is_locked && !HasContent(Data)) {
            for (const GetToken of [() => this.getWebViewToken(), () => this.getSavedToken()]) {
                Token = await GetToken();
                if (!Token) continue;
                Data = await Load(Token);
                if (Data && HasContent(Data)) break;
            }
        }
        return [Data, Token];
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
            Select("sort", "Sort By", [
                ["Latest Update", "update"], ["Title A-Z", "az"], ["Title Z-A", "za"], ["Highest Rated", "rating"],
                ["Most Chapters", "chapter_count"], ["Most Bookmarks", "bookmarks"]
            ]),
            {
                type_name: "GroupFilter", type: "genres", name: "Genres",
                state: Genres.map(([Label, Value]) => ({ type_name: "CheckBox", type: "genre", name: Label, value: Value, state: false }))
            },
            Select("status", "Status", [["All", ""], ["Ongoing", "ongoing"], ["Completed", "completed"], ["Hiatus", "hiatus"], ["Dropped", "dropped"]]),
            { type_name: "TextFilter", type: "min_chapters", name: "Minimum Chapters", state: "" }
        ];
    }

    // Now we move onto settings and preferences, depends on what you like! <3
    prefChoice(Key, Title, Summary, Values) {
        return {
            key: Key,
            multiSelectListPreference: { title: Title, summary: Summary, entries: ["Bold", "Italic"], entryValues: ["bold", "italic"], values: Values }
        };
    }

    prefText(Key, Title, Summary, Dialog, Value) {
        return {
            key: Key,
            editTextPreference: { title: Title, summary: Summary, value: Value, dialogTitle: Title, dialogMessage: Dialog }
        };
    }

    prefList(Key, Title, Summary, Entries, Values) {
        return {
            key: Key,
            listPreference: { title: Title, summary: Summary, valueIndex: 1, entries: Entries, entryValues: Values }
        };
    }

    get pageSizePreference() {
        return this.prefList("page_size", "Page Size", "Items loaded at a time in Popular and Latest.", ["10", "20", "40", "60"], ["10", "20", "40", "60"]);
    }

    get tokenPreference() {
        return this.prefText("auth_token", "Asura Login Token", "Optional. For Premium users to unlock Locked chapters manually.", "Paste the Authorization value.", "");
    }
}
