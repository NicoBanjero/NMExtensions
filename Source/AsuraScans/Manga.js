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
    "version": "0.0.1", // hopefully works on the first try, but if not, I'll fix it in the next update. I hope, I Pray
    "pkgPath": "",
    "notes": "Back-end rework, no changes to front-end."
}];

// @include Core.js

class DefaultExtension extends AsuraBase {
    get section() {
        return "comics";
    }

    get apiPath() {
        return "/api/series";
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
