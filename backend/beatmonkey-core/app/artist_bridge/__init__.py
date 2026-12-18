"""Optional Hermes native Telegram plugin and Core mailbox. No bot token or agent tools."""

import asyncio, os, re, json, sqlite3, hmac, time, logging
from contextlib import contextmanager, closing
from pathlib import Path

LABELS = {"approve": "Goedkeuren", "edit": "Aanpassen", "reject": "Afwijzen"}
PREFIX = "BeatMonkey · artiestcontrole\n"
_tasks = set()


class Mailbox:
    def __init__(self):
        self.owner = int(os.environ["ARTIST_OWNER_ID"])
        self.bot = int(os.environ["ARTIST_HERMES_BOT_ID"])
        self.key = bytes.fromhex(os.environ["ARTIST_BRIDGE_KEY"])
        self.path = Path(os.environ["ARTIST_BRIDGE_DB"])
        if (
            len(self.key) != 32
            or not self.path.is_absolute()
            or min(self.owner, self.bot) <= 0
        ):
            raise ValueError("invalid review bridge configuration")
        with self.tx() as c:
            c.execute(
                "create table if not exists mail(kind text,id text,body text,mac text,leased integer default 0,primary key(kind,id))"
            )

    @contextmanager
    def tx(self):
        with closing(sqlite3.connect(self.path, timeout=1)) as c, c:
            c.execute("begin immediate")
            yield c

    def mac(self, kind, key, body):
        return hmac.digest(
            self.key,
            json.dumps(["bm-v1", self.owner, self.bot, kind, key, body]).encode(),
            "sha256",
        ).hex()

    def put(self, kind, key, payload):
        body = json.dumps([int(time.time()), payload])
        mac = self.mac(kind, key, body)
        with self.tx() as c:
            c.execute(
                "insert or ignore into mail(kind,id,body,mac) values(?,?,?,?)",
                (kind, key, body, mac),
            )

    def read(self, c, kind, key):
        row = c.execute(
            "select body,mac from mail where kind=? and id=?", (kind, key)
        ).fetchone()
        if not row:
            return None
        body, mac = row
        if not hmac.compare_digest(self.mac(kind, key, body), mac):
            raise ValueError("invalid mailbox signature")
        issued, data = json.loads(body)
        if not 0 <= time.time() - issued <= 86400:
            return None
        return data

    def send(self, text, buttons):
        nonce = buttons[0][1].split(":")[1]
        self.put("proposal", nonce, [text, buttons])
        with self.tx() as c:
            return self.read(c, "receipt", nonce)

    async def deliver(self, bot):
        from telegram import (
            InlineKeyboardButton,
            InlineKeyboardMarkup,
            LinkPreviewOptions,
        )

        if bot.id != self.bot:
            return
        with self.tx() as c:
            row = c.execute(
                "select id from mail where kind='proposal' and leased<? and not exists(select 1 from mail r where r.kind='receipt' and r.id=mail.id) order by rowid limit 1",
                (time.time(),),
            ).fetchone()
            if not row:
                return
            nonce = row[0]
            data = self.read(c, "proposal", nonce)
            if not data:
                c.execute("delete from mail where kind='proposal' and id=?", row)
                return
            c.execute(
                "update mail set leased=? where kind='proposal' and id=?",
                (int(time.time()) + 120, nonce),
            )
        text, buttons = data
        keyboard = [
            [
                InlineKeyboardButton(LABELS[k], callback_data="bm:" + value)
                for k, value in buttons
            ]
        ]
        msg = await bot.send_message(
            chat_id=self.owner,
            text=PREFIX + text,
            reply_markup=InlineKeyboardMarkup(keyboard),
            parse_mode=None,
            protect_content=True,
            link_preview_options=LinkPreviewOptions(is_disabled=True),
        )
        if msg.chat.type != "private" or msg.chat.id != self.owner:
            raise ValueError("wrong DM")
        self.put("receipt", nonce, msg.message_id)

    def consume(self, q):
        with self.tx() as c:
            for (key,) in c.execute(
                "select id from mail where kind='decision' order by rowid limit 50"
            ).fetchall():
                data = self.read(c, "decision", key)
                if data:
                    nonce, mid, update = data
                    if self.read(c, "receipt", nonce) == mid:
                        with q.tx() as jobs:
                            j = jobs.execute(
                                "select state from jobs where nonce=?", (nonce,)
                            ).fetchone()
                        if j and j[0] == "notify":
                            continue  # receipt not yet committed by Core
                        if j:
                            q.decide(update, self.owner)
                c.execute("delete from mail where kind='decision' and id=?", (key,))
            c.execute(
                "delete from mail where json_extract(body,'$[0]')<?",
                (int(time.time()) - 86400,),
            )

    def accept(self, update):
        cb = update.callback_query
        msg = cb.message if cb else update.message
        if (
            not msg
            or not update.effective_user
            or update.effective_user.id != self.owner
            or msg.chat.type != "private"
            or msg.chat.id != self.owner
        ):
            return False
        original = msg if cb else msg.reply_to_message
        if (
            not original
            or not original.from_user
            or original.from_user.id != self.bot
            or not (original.text or "").startswith(PREFIX)
        ):
            return False
        mid = original.message_id
        chat = {"type": "private", "id": self.owner}
        sender = {"id": self.owner}
        if cb:
            action, nonce = cb.data[3:].split(":")
            event = {
                "callback_query": {
                    "from": sender,
                    "message": {"chat": chat, "message_id": mid},
                    "data": action + ":" + nonce,
                }
            }
        else:
            if (
                msg.edit_date
                or msg.forward_origin
                or not msg.text
                or not re.fullmatch(r"[\w][\w .&'’+()–-]{0,99}", msg.text)
                or msg.text != msg.text.strip()
            ):
                return False
            event = {
                "message": {
                    "chat": chat,
                    "from": sender,
                    "reply_to_message": {"message_id": mid},
                    "text": msg.text,
                }
            }
        with self.tx() as c:
            if not cb:
                row = c.execute(
                    "select id from mail where kind='receipt' and json_extract(body,'$[1]')=?",
                    (mid,),
                ).fetchone()
                if not row:
                    return False
                nonce = row[0]
            if self.read(c, "receipt", nonce) != mid:
                return False
            proposal = self.read(c, "proposal", nonce)
            if not proposal or original.text != PREFIX + proposal[0]:
                return False
            if cb and [action, cb.data[3:]] not in proposal[1]:
                return False
        self.put("decision", str(update.update_id), [nonce, mid, event])
        return True


def install(native, adapter):
    from telegram.ext import (
        CallbackQueryHandler,
        MessageHandler,
        filters,
        ApplicationHandlerStop,
    )

    box = Mailbox()

    class ReviewReply(filters.MessageFilter):
        def filter(self, message):
            parent = message.reply_to_message
            return bool(
                parent
                and parent.from_user
                and parent.from_user.id == box.bot
                and (parent.text or "").startswith(PREFIX)
            )

    async def receive(update, context):
        try:
            ok = context.bot.id == box.bot and box.accept(update)
            text = "Ontvangen voor controle" if ok else "Ongeldige of verlopen reactie"
            if update.callback_query:
                await update.callback_query.answer(text)
            elif ok:
                await update.message.reply_text(text)
        except Exception as exc:
            logging.warning("artist reply failed: %s", type(exc).__name__)
        raise ApplicationHandlerStop

    native.add_handler(
        CallbackQueryHandler(
            receive, pattern=r"^bm:(approve|edit|reject):[0-9a-f]{32}$"
        ),
        group=-50,
    )
    native.add_handler(MessageHandler(ReviewReply(), receive), group=-50)

    async def pump():
        while adapter._app is native:
            if native.running:
                try:
                    await box.deliver(native.bot)
                except Exception as exc:
                    logging.warning("artist delivery failed: %s", type(exc).__name__)
            await asyncio.sleep(2)

    task = asyncio.create_task(pump())
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


def register(ctx):
    if os.getenv("ARTIST_REPORTS") != "1":
        return
    ctx.register_telegram_handler(install)
