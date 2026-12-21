#!/usr/bin/env bash
# ==============================================================================
# Abu Tamim Unified ERP (v6.9.0) — Interactive Fly.io Secrets Setup
# Path in project: deploy/fly-secrets-v69.sh
# Usage:
#   chmod +x deploy/fly-secrets-v69.sh
#   ./deploy/fly-secrets-v69.sh                          # abu-tamim-foundation
#   ./deploy/fly-secrets-v69.sh --stage                  # بدون إعادة تشغيل فورية (قبل fly deploy)
#   ./deploy/fly-secrets-v69.sh --dry-run                # معاينة أسماء المتغيرات فقط بدون إرسال
#   ./deploy/fly-secrets-v69.sh --app my-other-app-name  # اسم تطبيق مخصّص
# ==============================================================================
set -euo pipefail
umask 077

APP_NAME="abu-tamim-foundation"
STAGE_FLAG=""
DRY_RUN=0

while [ $# -gt 0 ]; do
  case "$1" in
    --stage)
      STAGE_FLAG="--stage"
      ;;
    --dry-run)
      DRY_RUN=1
      ;;
    --app)
      shift
      if [ $# -eq 0 ] || [ -z "${1:-}" ]; then
        echo "خطأ: يرجى تمرير اسم التطبيق بعد --app" >&2
        exit 1
      fi
      APP_NAME="$1"
      ;;
    -h|--help)
      sed -n '2,10p' "$0"
      exit 0
      ;;
    *)
      APP_NAME="$1"
      ;;
  esac
  shift
done

FLY_BIN=""
if command -v fly >/dev/null 2>&1; then
  FLY_BIN="fly"
elif command -v flyctl >/dev/null 2>&1; then
  FLY_BIN="flyctl"
elif [ "$DRY_RUN" -eq 0 ]; then
  echo "خطأ: لم يتم العثور على أداة fly أو flyctl. ثبّتها أولاً ثم أعد المحاولة." >&2
  exit 1
fi

gen_hex() {
  local bytes="${1:-32}"
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "$bytes"
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c "import secrets; print(secrets.token_hex($bytes))"
  else
    echo "خطأ: يتطلب توليد المفاتيح العشوائية وجود openssl أو python3." >&2
    exit 1
  fi
}

confirm_yn() {
  local prompt="$1"
  local default_ans="${2:-N}"
  local ans=""
  read -r -p "$prompt " ans
  ans="${ans:-$default_ans}"
  case "$ans" in
    y|Y|yes|YES|نعم|ن) return 0 ;;
    *) return 1 ;;
  esac
}

read_secret_into() {
  local __var="$1"
  local __prompt="$2"
  local __val=""
  IFS= read -r -s -p "$__prompt" __val
  printf '\n'
  # إزالة محرف العودة \r إن وُجد عند اللصق
  __val="${__val%$'\r'}"
  printf -v "$__var" '%s' "$__val"
}

SECRET_NAMES=()
GENERATED_NOTES=()
PAYLOAD=""

add_secret() {
  local key="$1"
  local val="$2"
  if [ -z "$val" ]; then
    return 0
  fi
  if [[ "$val" == *$'\n'* ]] || [[ "$val" == *$'\r'* ]]; then
    echo "خطأ: القيمة الخاصة بـ $key تحتوي على سطر جديد غير مسموح به." >&2
    exit 1
  fi
  SECRET_NAMES+=("$key")
  PAYLOAD+="${key}=${val}"$'\n'
}

echo "================================================================"
echo " إعداد أسرار Fly.io — منظومة أبوتميم ERP (v6.9.0)"
echo " التطبيق المستهدف: ${APP_NAME}"
if [ "$DRY_RUN" -eq 1 ]; then
  echo " الوضع: معاينة فقط (--dry-run) — لن يُرسل أي شيء"
elif [ -n "$STAGE_FLAG" ]; then
  echo " الوضع: تجهيز مؤجّل (--stage) — سيُطبّق عند تنفيذ fly deploy"
else
  echo " الوضع: تطبيق مباشر (سيعيد Fly.io تشغيل التطبيق مرة واحدة)"
fi
echo " (تُقرأ القيم بإخفاء تام ولا تُحفظ في سجل الطرفية)"
echo "================================================================"
echo ""

# ------------------------------------------------------------------
# 1) النسخ الاحتياطي المشفّر والخارجي (AES-256-GCM + Telegram/Webhook)
# ------------------------------------------------------------------
echo "— [1/4] النسخ الاحتياطي المشفّر والخارجي —"
if confirm_yn "تفعيل/تحديث مفتاح التشفير BACKUP_ENC_KEY؟ (y/N)" "N"; then
  read_secret_into BKP_KEY "  أدخل BACKUP_ENC_KEY (اتركه فارغاً للتوليد التلقائي 64 حرفاً): "
  if [ -z "$BKP_KEY" ]; then
    BKP_KEY="$(gen_hex 32)"
    GENERATED_NOTES+=("BACKUP_ENC_KEY=${BKP_KEY}")
    echo "  ✓ تم توليد BACKUP_ENC_KEY عشوائياً."
  fi
  add_secret "BACKUP_ENC_KEY" "$BKP_KEY"
  unset BKP_KEY
fi

if confirm_yn "ربط النسخ الاحتياطي تلقائياً بقناة Telegram خاصة؟ (y/N)" "N"; then
  read_secret_into TG_TOKEN "  أدخل BACKUP_TELEGRAM_BOT_TOKEN (مخفي): "
  read -r -p "  أدخل BACKUP_TELEGRAM_CHAT_ID (مثال: -1001234567890): " TG_CHAT
  TG_CHAT="${TG_CHAT%$'\r'}"
  if [ -n "$TG_TOKEN" ] && [ -n "$TG_CHAT" ]; then
    if [[ ! "$TG_CHAT" =~ ^-?[0-9]+$ ]]; then
      echo "  ⚠ تنبيه: صيغة CHAT_ID غير رقمية — تحقق منها قبل المتابعة."
    fi
    add_secret "BACKUP_TELEGRAM_BOT_TOKEN" "$TG_TOKEN"
    add_secret "BACKUP_TELEGRAM_CHAT_ID" "$TG_CHAT"
  else
    echo "  تم تخطي Telegram (أحد الحقلين فارغ)."
  fi
  unset TG_TOKEN TG_CHAT
elif confirm_yn "استخدام BACKUP_WEBHOOK_URL بدلاً من Telegram؟ (y/N)" "N"; then
  read_secret_into BKP_HOOK "  أدخل رابط Webhook (يجب أن يبدأ بـ https://): "
  if [[ "$BKP_HOOK" == https://* ]]; then
    add_secret "BACKUP_WEBHOOK_URL" "$BKP_HOOK"
  elif [ -n "$BKP_HOOK" ]; then
    echo "  ✗ تم تجاهل الرابط لأنه لا يبدأ بـ https://"
  fi
  unset BKP_HOOK
fi
echo ""

# ------------------------------------------------------------------
# 2) WhatsApp Cloud API وWebhook الموافقة التلقائية
# ------------------------------------------------------------------
echo "— [2/4] WhatsApp Cloud API وWebhook —"
if confirm_yn "تفعيل/تحديث إشعارات WhatsApp Cloud API؟ (y/N)" "N"; then
  read_secret_into WA_TOK "  أدخل WHATSAPP_TOKEN (مخفي): "
  read -r -p "  أدخل WHATSAPP_PHONE_ID: " WA_PID
  WA_PID="${WA_PID%$'\r'}"
  read_secret_into WA_VER "  أدخل WHATSAPP_VERIFY_TOKEN (اتركه فارغاً للتوليد التلقائي): "
  if [ -z "$WA_VER" ]; then
    WA_VER="$(gen_hex 24)"
    GENERATED_NOTES+=("WHATSAPP_VERIFY_TOKEN=${WA_VER}")
    echo "  ✓ تم توليد WHATSAPP_VERIFY_TOKEN عشوائياً."
  fi
  # App Secret من لوحة مطوّر Meta — إلزامي للتحقق من توقيع Webhook في الإنتاج
  read_secret_into WA_APP_SECRET "  أدخل WHATSAPP_APP_SECRET (سر تطبيق Meta، مخفي): "
  add_secret "WHATSAPP_TOKEN" "$WA_TOK"
  add_secret "WHATSAPP_PHONE_ID" "$WA_PID"
  add_secret "WHATSAPP_VERIFY_TOKEN" "$WA_VER"
  add_secret "WHATSAPP_APP_SECRET" "$WA_APP_SECRET"
  unset WA_TOK WA_PID WA_VER WA_APP_SECRET
fi
echo ""

# ------------------------------------------------------------------
# 3) المساعد الذكي الشامل (AI Agent — اختياري)
# ------------------------------------------------------------------
echo "— [3/4] المساعد الذكي الشامل (اختياري) —"
if confirm_yn "إضافة مفتاح GEMINI_API_KEY؟ (y/N)" "N"; then
  read_secret_into GEM_KEY "  أدخل GEMINI_API_KEY (مخفي): "
  read -r -p "  اسم النموذج [Enter للافتراضي gemini-2.5-flash]: " GEM_MOD
  GEM_MOD="${GEM_MOD:-gemini-2.5-flash}"
  add_secret "GEMINI_API_KEY" "$GEM_KEY"
  if [ -n "$GEM_KEY" ]; then
    add_secret "GEMINI_MODEL" "$GEM_MOD"
  fi
  unset GEM_KEY GEM_MOD
fi

if confirm_yn "إضافة مفتاح OPENAI_API_KEY؟ (y/N)" "N"; then
  read_secret_into OAI_KEY "  أدخل OPENAI_API_KEY (مخفي): "
  read -r -p "  رابط الأساس [Enter للافتراضي https://api.openai.com/v1]: " OAI_URL
  read -r -p "  اسم النموذج [Enter للافتراضي gpt-4o-mini]: " OAI_MOD
  add_secret "OPENAI_API_KEY" "$OAI_KEY"
  if [ -n "$OAI_KEY" ]; then
    [ -n "$OAI_URL" ] && add_secret "OPENAI_BASE_URL" "$OAI_URL"
    add_secret "OPENAI_MODEL" "${OAI_MOD:-gpt-4o-mini}"
  fi
  unset OAI_KEY OAI_URL OAI_MOD
fi
echo ""

# ------------------------------------------------------------------
# 4) الأسرار الأساسية (فقط للنشر الأول — لا يُلمَس افتراضياً)
# ------------------------------------------------------------------
echo "— [4/4] الأسرار الأساسية (اتركها N إذا كان الخادم يعمل بالفعل) —"
if confirm_yn "هل تريد تعيين/تحديث JWT_SECRET؟ (تحذير: يُلغي الجلسات الحالية) (y/N)" "N"; then
  read_secret_into JWT_VAL "  أدخل JWT_SECRET (32+ حرفاً، أو اتركه فارغاً للتوليد التلقائي): "
  if [ -z "$JWT_VAL" ]; then
    JWT_VAL="$(gen_hex 32)"
    GENERATED_NOTES+=("JWT_SECRET=${JWT_VAL}")
    echo "  ✓ تم توليد JWT_SECRET عشوائياً."
  elif [ "${#JWT_VAL}" -lt 32 ]; then
    echo "  ✗ مرفوض: JWT_SECRET يجب أن يكون 32 حرفاً على الأقل." >&2
    exit 1
  fi
  add_secret "JWT_SECRET" "$JWT_VAL"
  unset JWT_VAL
fi

if confirm_yn "هل تريد تعيين/تحديث رابط قاعدة البيانات DATABASE_URL؟ (y/N)" "N"; then
  read_secret_into DB_VAL "  أدخل DATABASE_URL (مخفي): "
  add_secret "DATABASE_URL" "$DB_VAL"
  unset DB_VAL
fi
echo ""

# ------------------------------------------------------------------
# ملخص وتطبيق آمن عبر stdin (fly secrets import) بدون تمرير القيم في argv
# ------------------------------------------------------------------
if [ "${#SECRET_NAMES[@]}" -eq 0 ]; then
  echo "لم يتم اختيار أي أسرار للتحديث. إنهاء دون تغيير."
  exit 0
fi

echo "================================================================"
echo " الأسرار التي سيتم ضبطها على (${APP_NAME}):"
for k in "${SECRET_NAMES[@]}"; do
  echo "  • $k"
done
echo "================================================================"

if [ "$DRY_RUN" -eq 1 ]; then
  echo "انتهت المعاينة (--dry-run) بدون أي تعديل."
  exit 0
fi

if ! confirm_yn "تأكيد إرسال هذه الأسرار الآن عبر fly secrets import؟ (y/N)" "N"; then
  echo "تم الإلغاء — لم يتم إرسال أي أسرار."
  exit 0
fi

if [ -n "$STAGE_FLAG" ]; then
  printf '%s' "$PAYLOAD" | "$FLY_BIN" secrets import --app "$APP_NAME" --stage
else
  printf '%s' "$PAYLOAD" | "$FLY_BIN" secrets import --app "$APP_NAME"
fi
unset PAYLOAD

echo ""
echo "✓ تم تطبيق الأسرار بنجاح على ${APP_NAME}."

# حفظ اختياري للمفاتيح المولّدة تلقائياً في ملف محمي 0600 خارج Git
if [ "${#GENERATED_NOTES[@]}" -gt 0 ]; then
  echo ""
  echo "⚠ تم توليد مفاتيح عشوائية جديدة (${#GENERATED_NOTES[@]}). احتفظ بها في مكان آمن خارج الخادم (خاصة BACKUP_ENC_KEY)!"
  if confirm_yn "هل تريد حفظ المفاتيح المولّدة مؤقتاً في ملف محلي محمي (chmod 600)؟ (Y/n)" "Y"; then
    OUT_FILE="./.fly-generated-secrets-$(date +%Y%m%d-%H%M%S).local"
    printf '%s\n' "${GENERATED_NOTES[@]}" > "$OUT_FILE"
    chmod 600 "$OUT_FILE"
    echo "  ✓ حُفظت في: ${OUT_FILE}"
    echo "  ! انقلها إلى مدير كلمات المرور أو Google Drive الخاص بك ثم احذف الملف المحلي، ولا ترفعه إلى Git."
  else
    echo "  انسخ القيم التالية الآن واحفظها في مكان آمن:"
    for line in "${GENERATED_NOTES[@]}"; do
      echo "    $line"
    done
  fi
fi

echo ""
echo "خطوات التحقق:"
echo "  1) ${FLY_BIN} secrets list --app ${APP_NAME}"
if [ -n "$STAGE_FLAG" ]; then
  echo "  2) fly deploy --app ${APP_NAME}   (لتفعيل الأسرار المجهّزة)"
else
  echo "  2) curl -fsS https://${APP_NAME}.fly.dev/api/health"
fi
echo "  3) Callback URL لـ Meta WhatsApp Webhook:"
echo "     https://${APP_NAME}.fly.dev/api/v1/notifications/whatsapp/webhook  (الحقل: messages)"
