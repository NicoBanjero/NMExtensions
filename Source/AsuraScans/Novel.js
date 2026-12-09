// @out NovelExtensions/AsuraScans.js
const mangayomiSources = [{
    "name": "Asura Scans",
    "lang": "en",
    "baseUrl": "https://asurascans.com",
    "apiUrl": "https://api.asurascans.com",
    "iconUrl": "https://asurascans.com/images/logo.webp",
    "typeSource": "single",
    "itemType": 2,
    "isNsfw": false,
    "version": "0.1.1",
    "pkgPath": "",
    "notes": "Back-end rework, no changes to front-end."
}];

// @include Core.js

const ThoughtPattern = /(^|[\s(\["“—–…-])(['‘](?=[^\s'‘’])(?:[^'‘’]|['’](?=[A-Za-zÀ-ÿ]))*?[^\s'‘’]['’])(?![A-Za-zÀ-ÿ0-9])/g;
const BoldPattern = /(^|[^A-Za-zÀ-ÿ0-9*])\*\*(?=[^\s*])([^*]*?[^\s*])\*\*(?![A-Za-zÀ-ÿ0-9*])/g;
const ItalicPattern = /(^|[^A-Za-zÀ-ÿ0-9*])\*(?=[^\s*])([^*]*?[^\s*])\*(?![A-Za-zÀ-ÿ0-9*])/g;
const EscapeHtml = (Value) => Value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

class DefaultExtension extends AsuraBase {
    get section() {
        return "novels";
    }

    get apiPath() {
        return "/api/novel-series";
    }

    fetchChapter(Url, Token) {
        const Parts = this.removeSiteCode(Url).match(/\/novels\/([^/?#]+)\/chapter\/([^/?#]+)/);
        return Parts ? this.fetchJson(this.api + "/" + Parts[1] + "/chapter/" + Parts[2], Token) : null;
    }

    // The Decider, it decides what text gets formatted. 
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

    // A marker such as *** or ... also matches longer runs of the same character, not neccessarily needed but incase Asura decides to change it up in the future. <3
    isSceneBreak(Plain, Markers) {
        Plain = Plain.replace(/\\/g, "");
        return /^[*_~=#•·◆◇✦✧-]+$/.test(Plain) || Markers.some((Marker) =>
            Plain === Marker || (new Set(Marker).size === 1 && Plain.length >= Marker.length && [...Plain].every((Character) => Character === Marker[0])));
    }

    // Formats asterisks and quoted thoughts in the text only, never inside tags, due to reasons.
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
        const [Chapter, Token] = await this.loadUnlocked((Token) => this.fetchChapter(Url, Token), (Data) => Data.content_html);

        if (Chapter && Chapter.content_html) {
            const SavedGap = parseInt(Pref("paragraph_gap"), 10);
            const Gap = "<br>".repeat(SavedGap >= 0 ? SavedGap : 1);
            const SceneBreaks = this.getSceneBreaks();
            const QuoteStyle = this.readStyle("quote_format", []);
            const BracketStyle = this.readStyle("bracket_quote_format", []);
            const EffectsStyle = this.readStyle("effects_format", ["bold"]);
            const ThoughtStyle = this.readStyle("thought_format", ["italic"]);

            // Drops the "=====" lines the site puts under titles, always looked horrificly disgusting to me.
            const Cleaned = Chapter.content_html
                .replace(/<(p|h[1-6]|div)\b[^>]*>(\s*<[^>]+>)*\s*={3,}\s*(<[^>]+>\s*)*<\/\1>/gi, "")
                .replace(/={3,}/g, "");
            const Content = Cleaned.replace(/(<p\b[^>]*>)([\s\S]*?)(<\/p>)/gi, (Paragraph, Open, Inner, Close) => {
                const Plain = this.simplifyText(Inner.replace(/<[^>]*>/g, "")).trim();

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

    getSourcePreferences() { // My eyes, they burn. I don't know how to make this prettier, but it works. <3
        return [
            this.pageSizePreference,
            this.prefList("paragraph_gap", "Paragraph Gap", "Extra space between paragraphs.", ["None", "Normal", "Large", "Extra Large"], ["0", "1", "2", "3"]),
            this.prefText("scene_breaks", "Scene Break Markers", "Lines that count as a scene break, separated by commas. Example: ***, ...",
                "A line made only of one of these is shown centered and grayed out. Separate with commas.", "***"),
            this.prefChoice("effects_format", "Effects Text Style", "Sounds in capitals between asterisks, like *BOOM*.", ["bold"]),
            this.prefChoice("thought_format", "Thought Text Style", "Thoughts written as 'like this' or *like this*.", ["italic"]),
            this.prefChoice("quote_format", "Standalone Quote Style", "Lines that are only a quote, with no text before or after.", []),
            this.prefChoice("bracket_quote_format", "Bracketed Quote Style", "Lines that are only a quote inside brackets.", []),
            this.tokenPreference
        ];
    }
}
