"""Write site/public/index.html from the copy below, and copy llms.txt. Run it after editing: python3 site/build.py"""
import html
import json
import math
import re
from pathlib import Path

URL = "https://pi-telnyx.ryanyannelli.com/"
REPO = "https://github.com/yannelli/pi-telnyx"
INSTALL = "pi install git:github.com/yannelli/pi-telnyx"
DESCRIPTION = (
    "A pi extension that lets your coding agent phone you through Telnyx, give you a short update, "
    "ask its questions, and get back to work with your answers."
)
ROOT = Path(__file__).parent.parent
MARK = ROOT / "brand" / "mark.svg"

# One sample call: who speaks, the second they start, how long they talk, the part of the call, and the words.
# The order and the greeting are what src/brief.ts tells the voice agent to do.
CALL = [
    ("pi", 0, 5, "Greeting", "Hi Ada, it’s Pi with a quick update on the Friday release. Got a minute?"),
    ("you", 5.8, 1.2, "", "Sure, go ahead."),
    ("pi", 7.8, 7.6, "TLDR", "Tests pass and the branch is ready to merge. The migration locks the orders table for about four minutes."),
    ("you", 16.2, 0.6, "", "Okay."),
    ("pi", 17.8, 3, "Question 1", "Should it run tonight, or Saturday morning?"),
    ("you", 21.8, 1.8, "", "Saturday. Nine is fine."),
    ("pi", 24.8, 1.6, "Question 2", "Who signs off on QA?"),
    ("you", 27.4, 2, "", "Grace. She’s back Thursday."),
    ("pi", 30.8, 5.6, "Recap", "So the migration runs Saturday at nine, and Grace signs off on QA. Did I get that right?"),
    ("you", 37.2, 0.6, "", "Yep."),
    ("pi", 39, 1.8, "Goodbye", "Anything else to pass on?"),
    ("you", 41.6, 1.2, "", "No, that’s it."),
    ("pi", 44, 1.6, "", "Thanks, Ada. Bye."),
]

WAVE = "".join(f'<i style="--h:{h};--i:{i}"></i>' for i, h in enumerate([45, 70, 100, 55, 80, 95, 60, 35, 75, 50]))
CARD = '<div class="card"><span class="card-title">{title}</span><span class="card-right">{right}</span>{body}<span class="card-keys">{keys}</span></div>'

# The extension's own output, with sample names and numbers: columns, tab, what it shows, screen.
SCREENS = [
    ("live", 51, "During a call", "The clock, the last thing said, and how to hang up sit above the editor.", f"""<div class="said">Call me before you merge.</div>
<div class="tool"><b>phone_call</b><a> → me</a><d> · </d><m>the Friday release</m><d> · 2 questions</d>
<g>● Live</g><d> 0:24 </d><b>Ada</b></div>
<div class="row"><span><b><g>● LIVE</g></b><d> 0:24</d>  <b>Ada</b><m> · the Friday release</m></span><span class="wave">{WAVE}</span></div><div class="row"><span><m>they said </m><i>“Saturday. Nine is fine.”</i></span><d>esc hangs up</d></div><div class="edit"></div>"""),
    ("confirm", 51, "Before a new number", "pi shows who it’s calling, why, and every question. Press s to call and save the contact.", CARD.format(
        title="Call Grace?", right="<w>not in contacts</w>",
        body="""<m>About   </m>the staging database
<m>TLDR    </m>We need to reset staging tonight to test
        the migration.
<m>Ask     </m><a>1.</a> Can staging be reset tonight?
        <a>2.</a> Who should be told?""",
        keys="<b>enter</b> call · <b>s</b> call and save · <b>esc</b> don’t call")),
    ("voice", 51, "Voice and sound", "Pick a voice and hear it first. Cancel noise, record or don’t, and set how long it waits for an answer.", CARD.format(
        title="Voice and sound", right="<w>● 1 unsaved</w>",
        body="""<a>Voice</a>
<a>▸</a> <b>Voice</b>                 <m>Callie · Telnyx Ultra</m>  <w>●</w>
  Speed                 <m>normal</m>

<a>Sound</a>
  Noise cancelling      <m>ai-coustics</m>
  Background sound      <m>none</m>

<a>Recording</a>
  Record calls          <m>off</m>""",
        keys="<b>↑↓</b> move · <b>enter</b> edit · <b>s</b> save · <b>esc</b> back")),
    ("setup", 46, "Setup", "Paste a key, pick a number, and check the list. Nothing in your Telnyx account changes until you press Enter.", CARD.format(
        title="Review", right="<a>●●●●●</a><d> 5/5</d>",
        body="""<m>You          </m>Ada · +1 555-123-0000
<m>Calls from   </m>+1 312-555-0101

<m>When you press enter, pi will:</m>
<a>1.</a> Create the voice agent
<a>2.</a> Route +1 312-555-0101 to it
<a>3.</a> Save settings and the key""",
        keys="<b>enter</b> set up · <b>esc</b> back")),
    ("result", 50, "After a call", "pi reads your answers and keeps going. Expand the row for the whole call.", """<div class="tool"><b>phone_call</b><a> → me</a><d> · </d><m>the Friday release</m>
<g>✓ Call completed</g><d> · 0:46 · the voice agent hung up</d>
<a>Pi:</a> So the migration runs Saturday at nine,
    and Grace signs off on QA.
<g>Ada:</g> Yep.</div>
Migration set for Saturday at 9:00. I’ll merge
once Grace signs off."""),
]

RULES = [
    ("It says it’s an AI", "Anyone but you hears that in the first sentence, along with who it’s calling for."),
    ("New numbers need your OK", "If pi is running with nobody there to ask, it refuses the call."),
    ("Recording starts off", "Turn it on and everyone but you is told at the start of the call. You can play or delete a recording from the terminal."),
    ("Calls have a limit", "Telnyx ends a call after 10 minutes unless you change it. Press Esc to hang up sooner."),
    ("Your key stays put", "It sits in a file only you can read. pi never prints it."),
    ("Nothing to host", "pi-telnyx asks Telnyx how the call is going, so it needs no server, webhook, or open port."),
]

FAQ = [
    ("What do I need?", "pi or pi-rust, a Telnyx API key, and a Telnyx phone number. Setup walks you through all three and ends with a test call."),
    ("What does a call cost?", "pi-telnyx is free and MIT licensed. Telnyx bills you for voice minutes and AI Assistant use, and the rate depends on the country you call."),
    ("What happens if I don’t pick up?", "pi is told that nobody answered. If the call reaches voicemail, the voice agent leaves a short message and skips the questions."),
    ("Can pi keep working during the call?", "Yes. A background call returns right after it dials, and the transcript arrives as a message when the call ends."),
    ("Can it call other people?", "Yes, by contact name or phone number. Get their consent first. In the US, the FCC treats AI voices as artificial voices under the TCPA."),
    ("Can I change the voice?", "Yes. Run /telnyx voice to search the voices Telnyx offers, hear one, and pick it. Speed, noise cancelling, language, and turn taking are on the same screen."),
    ("Is this made by Telnyx?", "No. It’s an open source extension by Ryan Yannelli that uses the public Telnyx API."),
]


def bars(at: float, secs: float) -> str:
    count = max(3, round(secs * 5))
    heights = []
    for i in range(count):
        phrase = 0.62 + 0.38 * math.sin(i / count * math.pi)
        noise = abs(math.sin((at + 1) * 12.9 + i * 78.2)) * 0.62 + 0.38
        heights.append(round(phrase * noise * 100))
    return "".join(f'<i style="--h:{h}"></i>' for h in heights)


def clock(seconds: float) -> str:
    return f"0:{round(seconds):02d}"


def call_line(who: str, at: float, secs: float, part: str, words: str) -> str:
    name = "Pi" if who == "pi" else "You"
    label = f"<span>{part}</span>" if part else ""
    return (
        f'<li class="line line-{who}" data-who="{who}"><p class="line-meta"><b>{name}</b>{label}<time>{clock(at)}</time></p>'
        f'<p class="line-words">{words}</p><span class="line-wave" aria-hidden="true">{bars(at, secs)}</span></li>'
    )


def term_markup(art: str) -> str:
    """Expand the short color tags of SCREENS: m muted, d dim, g and a green, w amber."""
    art = re.sub(r"<([mdgaw])>", lambda tag: f'<span class="{"g" if tag[1] == "a" else tag[1]}">', art)
    return re.sub(r"</[mdgaw]>", "</span>", art)


def screen(name: str, cols: int, tab: str, text: str, art: str) -> str:
    return (
        f'<article class="screen" id="screen-{name}"><h3 class="screen-tab">{tab}</h3><p class="screen-text">{text}</p>'
        f'<div class="screen-art" aria-hidden="true"><div class="term" style="--cols:{cols}">{term_markup(art)}</div></div></article>'
    )


def question(q: str, a: str) -> str:
    return f'<details name="faq"><summary>{q}</summary><p>{a}</p></details>'


def structured_data() -> str:
    graph = [
        {
            "@type": "SoftwareApplication", "@id": f"{URL}#app", "name": "pi-telnyx", "url": URL, "description": DESCRIPTION,
            "applicationCategory": "DeveloperApplication", "operatingSystem": "macOS, Linux, Windows",
            "image": f"{URL}assets/social.jpg", "license": "https://opensource.org/license/mit", "sameAs": [REPO],
            "offers": {"@type": "Offer", "price": "0", "priceCurrency": "USD"},
            "author": {"@type": "Person", "name": "Ryan Yannelli", "url": "https://ryanyannelli.com/"},
        },
        {"@type": "FAQPage", "@id": f"{URL}#questions", "mainEntity": [
            {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a in FAQ
        ]},
    ]
    return json.dumps({"@context": "https://schema.org", "@graph": graph}, ensure_ascii=False).replace("<", "\\u003c")


def main() -> None:
    here = Path(__file__).parent
    mark = MARK.read_text().replace(' xmlns="http://www.w3.org/2000/svg"', "").replace("#0a0d0b", "currentColor").replace("<svg ", '<svg class="mark" aria-hidden="true" ')
    values = {
        "URL": URL, "REPO": REPO, "INSTALL": INSTALL, "DESCRIPTION": html.escape(DESCRIPTION), "MARK": mark, "JSONLD": structured_data(),
        "CALL": "\n".join(call_line(*line) for line in CALL),
        "SCREENS": "\n".join(screen(*item) for item in SCREENS),
        "RULES": "\n".join(f"<li><h3>{title}</h3><p>{text}</p></li>" for title, text in RULES),
        "FAQ": "\n".join(question(*item) for item in FAQ),
    }
    page = (here / "index.template.html").read_text()
    for key, value in values.items():
        page = page.replace("{{" + key + "}}", value)
    if "{{" in page:
        raise SystemExit(f"Unfilled placeholder: {page[page.index('{{'):][:40]}")
    (here / "public" / "index.html").write_text(page)
    (here / "public" / "llms.txt").write_text((ROOT / "llms.txt").read_text())


main()
