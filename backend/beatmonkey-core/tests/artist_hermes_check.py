"""Run in an empty Hermes home, no credentials. Telegram transport is in-process."""

import asyncio, json, os, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
from telegram import Update
from telegram.ext import Application
from telegram.request import BaseRequest
from hermes_cli.plugins import PluginManager, PluginManifest, PluginContext
from plugins.platforms.telegram.adapter import TelegramAdapter
from app import artist_bridge as bridge
import test_artist_reports as fixture


class Transport(BaseRequest):
    def __init__(self):
        super().__init__()
        self.sent = []
        self.delivered = asyncio.Event()

    @property
    def read_timeout(self):
        return 1

    async def initialize(self):
        pass

    async def shutdown(self):
        pass

    async def do_request(self, url, method, request_data=None, **kw):
        api = url.rsplit("/", 1)[1]
        bot = dict(id=42, first_name="Test", is_bot=True, username="fixture_bot")
        if api == "getMe":
            result = bot
        elif api == "sendMessage" and "reply_markup" not in request_data.parameters:
            result = {
                "message_id": 100,
                "date": 123,
                "chat": {"type": "private", "id": 7},
                "from": bot,
                "text": request_data.parameters["text"],
            }
        elif api == "sendMessage":
            args = request_data.parameters
            assert int(args["chat_id"]) == 7
            result = {
                "message_id": len(self.sent) + 1,
                "date": 123,
                "chat": {"type": "private", "id": 7},
                "from": bot,
                "text": args["text"],
                "reply_markup": args["reply_markup"],
            }
            self.sent.append(result)
            self.delivered.set()
        elif api == "answerCallbackQuery":
            result = True
        else:
            raise AssertionError(api)
        return 200, json.dumps(dict(ok=True, result=result)).encode()


class Integration(unittest.IsolatedAsyncioTestCase):
    async def test_native_gateway(self):
        f = fixture.Flow()
        f.setUp()
        self.addCleanup(f.doCleanups)
        env = dict(
            ARTIST_REPORTS="1",
            ARTIST_OWNER_ID="7",
            ARTIST_HERMES_BOT_ID="42",
            ARTIST_BRIDGE_DB=str(f.file.parent / "bridge"),
            ARTIST_BRIDGE_KEY=os.urandom(32).hex(),
        )
        with patch.dict(os.environ, {}, clear=True), patch.object(
            PluginContext, "register_telegram_handler"
        ) as reg_disabled:
            bridge.register(
                PluginContext(PluginManifest("artist_bridge"), PluginManager())
            )
            reg_disabled.assert_not_called()
        with patch.dict(os.environ, env):
            box = bridge.Mailbox()
            transport = Transport()
            transport.sent = []
            app = (
                Application.builder()
                .token("42:fixture")
                .request(transport)
                .get_updates_request(Transport())
                .updater(None)
                .build()
            )
            manager = PluginManager()
            bridge.register(PluginContext(PluginManifest("artist_bridge"), manager))
            adapter = object.__new__(TelegramAdapter)
            from gateway.config import Platform

            adapter.platform = Platform.TELEGRAM
            adapter._plugin_handler_native = None
            adapter._plugin_handlers_wired = None
            adapter._app = app
            async with app:
                with patch(
                    "hermes_cli.plugins.get_plugin_manager", return_value=manager
                ):
                    adapter._wire_plugin_handlers(app)
                    adapter._wire_plugin_handlers(app)
                self.assertEqual(len(app.handlers[-50]), 2)
                f.post()

                def step():
                    f.q.step(
                        f.q.rows()[0],
                        lambda src: {"artist": fixture.NAME},
                        box.send,
                        None,
                        None,
                    )

                step()
                step()
                await app.start()
                try:
                    await asyncio.wait_for(transport.delivered.wait(), timeout=5)
                finally:
                    await app.stop()
                await box.deliver(app.bot)
                step()
                self.assertEqual(len(transport.sent), 1)
                self.assertEqual(f.q.rows()[0]["state"], "review")

                async def click(i, action, uid=7):
                    msg = transport.sent[i]
                    data = next(
                        b["callback_data"]
                        for b in msg["reply_markup"]["inline_keyboard"][0]
                        if b["callback_data"].startswith("bm:" + action + ":")
                    )
                    cb = {
                        "id": "fixture",
                        "chat_instance": "x",
                        "from": {"id": uid, "first_name": "Owner", "is_bot": False},
                        "message": msg,
                        "data": data,
                    }
                    await app.process_update(
                        Update.de_json(
                            {"update_id": 123, "callback_query": cb}, app.bot
                        )
                    )
                    box.consume(f.q)

                await click(0, "approve", 8)
                self.assertEqual(f.q.rows()[0]["state"], "review")
                await click(0, "edit")
                self.assertEqual(f.q.rows()[0]["state"], "editing")
                message = {
                    "message_id": 99,
                    "chat": {"type": "private", "id": 7},
                    "date": 123,
                    "from": {"id": 7, "first_name": "Owner", "is_bot": False},
                    "text": "Space 92",
                    "reply_to_message": transport.sent[0],
                }
                await app.process_update(
                    Update.de_json({"update_id": 124, "message": message}, app.bot)
                )
                box.consume(f.q)
                step()
                await box.deliver(app.bot)
                step()
                self.assertEqual(len(transport.sent), 2)
                await click(0, "approve")
                self.assertEqual(f.q.rows()[0]["state"], "review")
                await click(1, "approve")
                await click(1, "reject")
                self.assertEqual(f.q.rows()[0]["state"], "approved")
                self.assertEqual(str(fixture.ID3(f.file)["TPE1"]), "Unknown")
                step()
                self.assertEqual(str(fixture.ID3(f.file)["TPE1"]), "Space 92")
                adapter._app = None

    async def test_integrity(self):
        with tempfile.TemporaryDirectory() as work, patch.dict(
            os.environ,
            ARTIST_OWNER_ID="7",
            ARTIST_HERMES_BOT_ID="42",
            ARTIST_BRIDGE_DB=str(Path(work) / "bridge"),
            ARTIST_BRIDGE_KEY=os.urandom(32).hex(),
        ):
            box = bridge.Mailbox()
            box.put("receipt", "abc", 12)
            with box.tx() as c:
                self.assertEqual(box.read(c, "receipt", "abc"), 12)
                with patch("app.artist_bridge.time.time", return_value=4102444800):
                    self.assertIsNone(box.read(c, "receipt", "abc"))
                c.execute("update mail set body='[1,99]'")
                with self.assertRaises(ValueError):
                    box.read(c, "receipt", "abc")


if __name__ == "__main__":
    unittest.main()
