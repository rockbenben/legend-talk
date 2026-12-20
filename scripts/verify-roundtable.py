"""Run after npm run build with Python Playwright and its Chromium installed."""
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Event, Thread

from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[1] / "dist"
TOPIC = "Should we fund the trial?"
CLAIM = "Participation limits the result."
QUESTION = "What if attendance drops?"
BEARING = "Low attendance can invalidate the trial."
ANSWER = "The sample would be too small."
PARTIAL = "Unfinished synthesis"
RESUMED = "Resumed synthesis"
RETRIED = "Regenerated synthesis"
DONE = '\n<!--LT_ROUND_PLAN {"status":"done","question":"","speakers":[]}-->'


class Fixture(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        if self.path != "/v1/chat/completions":
            self.send_error(404)
            return
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.prompts.append(body["messages"])
        reply = next(self.server.replies, None)
        if not reply:
            self.send_error(500, "Unexpected additional turn")
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        data = json.dumps({"choices": [{"delta": {"content": reply}}]})
        self.wfile.write(f"data: {data}\n\n".encode())
        if reply == PARTIAL:
            self.connection.settimeout(20)
            try:
                if self.connection.recv(1):
                    return
            except ConnectionError:
                pass
            self.server.cancelled.set()
        else:
            self.wfile.write(b"data: [DONE]\n\n")


def seed(page, server, history, characters, replies):
    server.prompts = []
    server.cancelled = Event()
    server.replies = iter(replies)
    origin = f"http://127.0.0.1:{server.server_port}"
    settings = dict(language="en", defaultProvider="llm", defaultModel="fixture",
                    customBaseUrl=origin + "/v1")
    chat = dict(id="verify", type="roundtable", title=TOPIC, characters=characters,
                messages=history, createdAt=1, updatedAt=3)
    page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(origin + "/")
               else route.abort())
    page.route(origin + "/seed", lambda route: route.fulfill(content_type="text/html", body=""), times=1)
    page.goto(origin + "/seed")
    page.evaluate("""([settings, chat]) => {
        localStorage.setItem('legend-talk-settings', JSON.stringify({version: 4, state: settings}))
        localStorage.setItem('legend-talk-conversations', JSON.stringify({version: 0, state: {conversations: [chat]}}))
    }""", [settings, chat])
    page.goto(origin + "/#/en/chat/verify")

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def saved():
        return page.evaluate("JSON.parse(localStorage.getItem('legend-talk-conversations')).state.conversations[0]")

    return button, saved


def verify(page, server):
    checkpoint = dict(status="continue", speakers=["socrates"], question=QUESTION,
                      grounding=dict(statementId="source", bearing=BEARING))
    history = [
        dict(id="topic", role="user", content=TOPIC, timestamp=1),
        dict(id="source", role="character", characterId="plato", content=CLAIM, timestamp=2),
        dict(id="host", role="character", characterId="__moderator__", content="Opening views",
             roundSelection=checkpoint, timestamp=3),
    ]
    button, saved = seed(page, server, history, ["plato", "socrates"],
                         [ANSWER, PARTIAL, RESUMED + DONE, RETRIED + DONE])
    button("Ask Socrates").click()
    button("Ask guest").click()
    expect(page.get_by_text(PARTIAL, exact=True)).to_be_visible()
    button("Stop").click()
    assert server.cancelled.wait(5), "Stop did not close the host stream"
    button("Replace: Socrates").click()
    picker = page.get_by_role("dialog")
    picker.get_by_role("textbox").fill("Aristotle")
    picker.get_by_text("Aristotle", exact=True).click()
    expect(picker).to_be_hidden()
    paused = saved()
    assert paused["characters"] == ["plato", "aristotle"]
    assert paused["messages"][-1]["content"] == PARTIAL
    page.reload()
    button("Resume discussion").click()
    expect(page.get_by_text(RESUMED, exact=True)).to_be_visible()
    expect(button("Ask Aristotle")).to_be_visible()
    resumed = saved()["messages"]
    assert resumed[:-1] == paused["messages"][:-1]
    assert resumed[-1]["id"] == paused["messages"][-1]["id"]
    assert len(server.prompts) == 3
    button("Regenerate").last.click()
    expect(page.get_by_text(RETRIED, exact=True)).to_be_visible()
    expect(button("Ask Aristotle")).to_be_visible()
    assert saved()["messages"][:-1] == resumed[:-1]
    assert len(server.prompts) == 4
    assert QUESTION in "\n".join(msg["content"] for msg in server.prompts[0])
    for request in server.prompts[1:]:
        context = "\n".join(msg["content"] for msg in request if msg["role"] != "system")
        for required in (TOPIC, QUESTION, CLAIM, BEARING, ANSWER, "Socrates"):
            assert required in context, (required, context)
        assert PARTIAL not in context and RESUMED not in context
    print(f"PASS ({page.viewport_size['width']}px): nominate, stop, replace, reload, resume in place, "
          "regenerate. One guest and three grounded host requests.")


def legacy_message(key, speaker=None, **fields):
    return dict(id=key, content=key, timestamp=1, **fields,
                **(dict(role="character", characterId=speaker) if speaker else dict(role="user")))


def verify_legacy_focus(page, server):
    scope = "Limit the trial to remote workers"
    history = [legacy_message(TOPIC), legacy_message("Update", focusSnapshot=TOPIC),
               legacy_message(scope, "__focus__"), legacy_message(CLAIM, "plato"),
               legacy_message("Conclusion", "__moderator__")]
    button, saved = seed(page, server, history, ["plato", "socrates"], [ANSWER, ANSWER, RETRIED + DONE])
    page.locator("textarea:visible").fill("Specify costs")
    button("Update focus").click()
    expect(button("Narrow this topic")).to_be_visible()
    page.reload()
    button("Narrow this topic").click()
    expect(page.get_by_text(RETRIED, exact=True)).to_be_visible()
    assert len(server.prompts) == 3
    assert scope in json.dumps(saved())
    for prompt in server.prompts:
        context = "\n".join(m["content"] for m in prompt if m["role"] != "system")
        assert scope in context and "Specify costs" in context, context
    print(f"PASS ({page.viewport_size['width']}px): legacy focus survives refinement and reload.")


def verify_legacy_replay(page, server, index):
    roster = ["plato", "socrates", "munger", "taleb"]
    history = [legacy_message(TOPIC)]
    for r in ("First", "Second"):
        history.extend(legacy_message(f"{r} {guest}", guest) for guest in roster)
        history.append(legacy_message(f"{r} conclusion", "__moderator__"))
    guest_replies = [f"New {guest}" for guest in roster[index:]]
    button, saved = seed(page, server, history, roster, guest_replies + [RETRIED + DONE])
    target = page.get_by_text(f"Second {roster[index]}", exact=True)
    row = page.locator(".group").filter(has=target)
    row.get_by_role("button", name="Regenerate", exact=True).click()
    expect(page.get_by_text(RETRIED, exact=True)).to_be_visible()
    messages = saved()["messages"]
    assert messages[:6 + index] == history[:6 + index]
    assert [m["characterId"] for m in messages[6:]] == roster + ["__moderator__"]
    assert len(server.prompts) == len(guest_replies) + 1
    print(f"PASS ({page.viewport_size['width']}px): legacy round two, replay from seat {index + 1}.")


def verify_interrupted_replay(page, server, first):
    roster = ["plato", "socrates", "munger", "taleb"]
    order = [first] + [guest for guest in roster if guest != first]
    history = [legacy_message(TOPIC)]
    for label, speakers in [("First", roster), ("Second", order)]:
        history.extend(legacy_message(f"{label} {guest}", guest) for guest in speakers)
        history.append(legacy_message(f"{label} conclusion", "__moderator__"))
    replies = [f"Completed {guest}" for guest in order]
    button, saved = seed(page, server, history, roster, [PARTIAL, *replies, RETRIED + DONE])
    target = page.get_by_text(f"Second {first}", exact=True)
    page.locator(".group").filter(has=target).get_by_role("button", name="Regenerate", exact=True).click()
    expect(page.get_by_text(PARTIAL, exact=True)).to_be_visible()
    button("Stop").click()
    assert server.cancelled.wait(5)
    stopped = saved()["messages"][-1]
    page.reload()
    button("Resume discussion").click()
    expect(page.get_by_text(RETRIED, exact=True)).to_be_visible()
    messages = saved()["messages"][6:]
    assert [m["characterId"] for m in messages] == order + ["__moderator__"], messages
    assert stopped["roundSelection"]["speakers"] == order
    assert messages[0]["id"] == stopped["id"]
    assert len(server.prompts) == 6
    evidence = "\n".join(m["content"] for m in server.prompts[-1] if m["role"] != "system")
    assert PARTIAL not in evidence and evidence.count("[Statement ") == 4, evidence
    for i, reply in enumerate(replies, 1):
        assert f"[Statement {i}] {reply}" in evidence
    print(f"PASS ({page.viewport_size['width']}px): stop, reload and resume replay led by {first}.")


def verify_chair_branch(page, server, archived):
    scope = "Only fund remote teams"
    history = [legacy_message(TOPIC), legacy_message("Change scope", focusSnapshot=TOPIC)]
    if not archived:
        history.append(legacy_message(scope, "__focus__"))
    history.extend([legacy_message(CLAIM, "plato"), legacy_message("Old synthesis", "__moderator__")])
    if archived:
        history.extend([legacy_message("Later instruction", focusSnapshot=scope),
                        legacy_message("Later draft", "__focus__")])
    button, saved = seed(page, server, history, ["plato", "socrates"], [ANSWER, ANSWER, RETRIED + DONE])
    target = page.get_by_text("Change scope", exact=True)
    row = page.locator(".group").filter(has=target)
    row.get_by_role("button", name="New chat from here", exact=True).click()
    page.wait_for_url(lambda url: "/chat/" in url and not url.endswith("/verify"))
    page.reload()
    button("Resume discussion").click()
    expect(page.get_by_text(RETRIED, exact=True)).to_be_visible()
    assert saved()["messages"][1].get("focusDirective") == scope
    assert len(server.prompts) == 3
    for prompt in server.prompts:
        text = "\n".join(m["content"] for m in prompt if m["role"] != "system")
        assert scope in text and "Later" not in text and CLAIM not in text, text
    print(f"PASS ({page.viewport_size['width']}px): chair branch, archived={archived}.")


if __name__ == "__main__":
    if not (DIST / "index.html").exists():
        raise SystemExit("Run npm run build first.")
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(Fixture, directory=str(DIST))) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            try:
                for width, height in [(1440, 1100), (390, 844)]:
                    for scenario, args in [(verify, ()), (verify_legacy_focus, ()),
                                           (verify_interrupted_replay, ("plato",)),
                                           (verify_interrupted_replay, ("taleb",)),
                                           (verify_chair_branch, (False,)), (verify_chair_branch, (True,)),
                                           *((verify_legacy_replay, (i,)) for i in range(4))]:
                        page = browser.new_page(viewport={"width": width, "height": height})
                        page.set_default_timeout(7000)
                        try:
                            scenario(page, server, *args)
                        except Exception:
                            print(page.locator("body").inner_text())
                            raise
                        finally:
                            page.close()
            finally:
                browser.close()
                server.shutdown()
