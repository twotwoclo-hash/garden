import os
import logging
from pathlib import Path
from datetime import datetime

import fitz
from dateutil.relativedelta import relativedelta
from telegram import Update, ReplyKeyboardMarkup, KeyboardButton
from telegram.ext import (
    Application,
    CommandHandler,
    MessageHandler,
    ConversationHandler,
    ContextTypes,
    filters,
)

# Render собирает stdout/stderr и показывает эти сообщения в Logs.
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)

SUM, NUMBER = range(2)

BOT_TOKEN = os.environ["BOT_TOKEN"]
WEBHOOK_URL = os.environ["WEBHOOK_URL"].rstrip("/")
PORT = int(os.environ.get("PORT", "10000"))

BASE_DIR = Path(__file__).resolve().parent
TEMPLATE_PATH = BASE_DIR / "sert_temp.pdf"


async def start(update: Update, context: ContextTypes.DEFAULT_TYPE):
    logging.info("Получена команда /start")
    keyboard = [[KeyboardButton("🧾 Получить сертификат")]]
    reply_markup = ReplyKeyboardMarkup(keyboard, resize_keyboard=True)
    await update.message.reply_text(
        "Нажмите кнопку ниже:",
        reply_markup=reply_markup,
    )
    return ConversationHandler.END


async def ping(update: Update, context: ContextTypes.DEFAULT_TYPE):
    logging.info("Получена команда /ping")
    await update.message.reply_text("✅ Бот жив и на связи!")


async def cert_entry(update: Update, context: ContextTypes.DEFAULT_TYPE):
    logging.info("Пользователь начал оформление сертификата")
    await update.message.reply_text("Введите номинал:")
    return SUM


async def get_sum(update: Update, context: ContextTypes.DEFAULT_TYPE):
    user_input = update.message.text.strip()
    if not user_input.isdigit():
        await update.message.reply_text(
            "Ошибка: введите только цифры для номинала."
        )
        return SUM

    context.user_data["sum"] = user_input
    await update.message.reply_text("Введите номер сертификата:")
    return NUMBER


async def get_number(update: Update, context: ContextTypes.DEFAULT_TYPE):
    user_input = update.message.text.strip()
    if not user_input.isdigit():
        await update.message.reply_text(
            "Ошибка: введите только цифры для номера сертификата."
        )
        return NUMBER

    number = user_input
    context.user_data["number"] = number
    user_sum = context.user_data["sum"]
    valid_until = (
        datetime.now() + relativedelta(months=3)
    ).strftime("%d.%m.%Y")

    output_path = BASE_DIR / f"сертификат_#{number}.pdf"

    try:
        if not TEMPLATE_PATH.is_file():
            raise FileNotFoundError(
                f"Файл шаблона не найден: {TEMPLATE_PATH.name}"
            )

        with fitz.open(TEMPLATE_PATH) as doc:
            if doc.page_count < 2:
                await update.message.reply_text(
                    "Ошибка: в шаблоне должно быть минимум 2 страницы."
                )
                return ConversationHandler.END

            page = doc[1]
            page.insert_text(
                (165, 245), user_sum,
                fontsize=20, fontname="helv", color=(1, 1, 1)
            )
            page.insert_text(
                (180, 285), valid_until,
                fontsize=20, fontname="helv", color=(1, 1, 1)
            )
            page.insert_text(
                (20, 420), f"#{number}",
                fontsize=10, fontname="helv", color=(1, 1, 1)
            )
            doc.save(

    output_path,

    incremental=False,

    garbage=4,

    deflate=True,

    deflate_images=True,

    deflate_fonts=True

)

    except Exception:
        logging.exception("Не удалось сформировать PDF")
        await update.message.reply_text(
            "Не удалось сформировать сертификат. Проверьте шаблон PDF."
        )
        return ConversationHandler.END

    try:
        with output_path.open("rb") as pdf_file:
            await update.message.reply_document(
                pdf_file,
                filename=output_path.name,
            )
        logging.info("Сертификат #%s отправлен", number)
    except Exception:
        logging.exception("Не удалось отправить PDF в Telegram")
        await update.message.reply_text(
            "Сертификат сформирован, но не удалось отправить файл."
        )
    finally:
        try:
            output_path.unlink(missing_ok=True)
        except OSError:
            logging.exception("Не удалось удалить временный PDF")

    return ConversationHandler.END


async def cancel(update: Update, context: ContextTypes.DEFAULT_TYPE):
    logging.info("Пользователь отменил оформление сертификата")
    await update.message.reply_text("Операция отменена.")
    return ConversationHandler.END


async def error_handler(
    update: object,
    context: ContextTypes.DEFAULT_TYPE,
) -> None:
    error = context.error
    if error is not None:
        logging.error(
            "Ошибка при обработке обновления: %s",
            error,
            exc_info=(type(error), error, error.__traceback__),
        )
    else:
        logging.error("Неизвестная ошибка при обработке обновления")


def main():
    if not WEBHOOK_URL.startswith("https://"):
        raise ValueError("WEBHOOK_URL должен начинаться с https://")

    application = Application.builder().token(BOT_TOKEN).build()

    conversation_handler = ConversationHandler(
        entry_points=[
            MessageHandler(
                filters.Regex("^🧾 Получить сертификат$"),
                cert_entry,
            ),
            CommandHandler("cert", cert_entry),
        ],
        states={
            SUM: [
                MessageHandler(filters.TEXT & ~filters.COMMAND, get_sum)
            ],
            NUMBER: [
                MessageHandler(filters.TEXT & ~filters.COMMAND, get_number)
            ],
        },
        fallbacks=[CommandHandler("cancel", cancel)],
    )

    application.add_handler(CommandHandler("start", start))
    application.add_handler(CommandHandler("ping", ping))
    application.add_handler(conversation_handler)
    application.add_error_handler(error_handler)

    logging.info(
        "Запуск webhook-сервера: host=0.0.0.0 port=%s url=%s",
        PORT,
        WEBHOOK_URL,
    )

    # run_webhook сам устанавливает webhook. Отдельный set_webhook
    # здесь не нужен: прежний вызов был без await и создавал coroutine,
    # которая фактически не выполнялась.
    # Меньшее число одновременных соединений снижает всплески запросов
    # к бесплатному экземпляру Render.
    application.run_webhook(
        listen="0.0.0.0",
        port=PORT,
        webhook_url=WEBHOOK_URL,
        max_connections=5,
        drop_pending_updates=False,
    )


if __name__ == "__main__":
    main()
