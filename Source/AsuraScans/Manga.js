// @out MangaExtensions/AsuraScans.js
const mangayomiSources = [{
    "name": "Asura Scans",
    "lang": "en",
    "baseUrl": "https://asurascans.com",
    "apiUrl": "https://api.asurascans.com",
    "iconUrl": "https://asurascans.com/images/logo.webp",
    "typeSource": "single",
    "itemType": 0,
    "isNsfw": false,
    "version": "0.0.2",
    "pkgPath": "",
    "notes": "Cloudfare fixing.. cloudfare... cloudfare.."
}];

// @include Core.js

class DefaultExtension extends AsuraBase {
    get section() {
        return "comics";
    }

    get apiPath() {
        return "/api/series";
    }

    htmlToText(Html) {
        return (Html || "")
            .replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n\n").replace(/<[^>]*>/g, "")
            .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0*39;/g, "'").replace(/&amp;/g, "&")
            .replace(/\n{3,}/g, "\n\n").trim();
    }

    // the images themselves sit behind a cloudflare protection, so we fetch the details and images straight from the API. wunderbar
    async getDetail(Url) {
        const Match = this.removeSiteCode((Url || "").trim().replace(/^https?:\/\/[^/]+/, "").replace(/[?#].*$/, "").replace(/\/$/, "")).match(/^\/comics\/([^/]+)$/);
        if (!Match) throw new Error('Not a comic URL: "' + Url + '"');
        const Slug = Match[1];
        const Info = await this.fetchJson(this.api + "/" + Slug, "");
        const Series = Info && Info.series;
        if (!Series) throw new Error("Could not load this comic.");
        const List = await this.fetchJson(this.api + "/" + Slug + "/chapters", "");
        const Chapters = (Array.isArray(List) ? List : [])
            .sort((First, Second) => Second.number - First.number)
            .map((Chapter) => ({
                name: "Chapter " + Chapter.number,
                url: this.site + "/comics/" + Slug + "/chapter/" + Chapter.number,
                dateUpload: String(Date.parse(Chapter.published_at) || Date.now())
            }));
        return {
            link: this.site + "/comics/" + Slug,
            name: Series.title,
            imageUrl: Series.cover || this.site + "/images/logo.webp",
            description: this.htmlToText(Series.description),
            author: Series.author || "",
            status: StatusCodes[(Series.status || "").toLowerCase()] ?? 5,
            genre: (Series.genres || []).map((Genre) => Genre.name),
            chapters: Chapters
        };
    }

    async getPageList(Url) {
        const Parts = this.removeSiteCode(Url).match(/\/comics\/([^/?#]+)\/chapter\/([^/?#]+)/);
        if (!Parts) throw new Error('Not a comic chapter URL: "' + Url + '"');
        const [Data] = await this.loadUnlocked(
            (Token) => this.fetchJson(this.api + "/" + Parts[1] + "/chapters/" + Parts[2], Token),
            (Data) => Data.chapter && Data.chapter.pages && Data.chapter.pages.length);
        if (!Data || !Data.chapter || !Data.chapter.pages || !Data.chapter.pages.length) {
            throw new Error(Data && Data.is_locked ? "This chapter is locked. Log in to Asura in the app's WebView, then reload." : "Could not load this chapter.");
        }
        return Data.chapter.pages.map((Page) => Page.url);
    }

    getSourcePreferences() {
        return [
            this.pageSizePreference, 
            this.tokenPreference
        ];
    }
}
