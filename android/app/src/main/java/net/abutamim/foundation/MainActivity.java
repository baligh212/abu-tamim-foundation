package net.abutamim.foundation;
import android.app.Activity;import android.graphics.Color;import android.os.Bundle;import android.view.Gravity;import android.widget.*;
import java.util.ArrayDeque;
public class MainActivity extends Activity{
  private final ArrayDeque<String> stack=new ArrayDeque<>(); private long lastBack=0;
  protected void onCreate(Bundle b){super.onCreate(b);show("home",false);}
  private LinearLayout root(){LinearLayout l=new LinearLayout(this);l.setOrientation(LinearLayout.VERTICAL);l.setPadding(48,64,48,48);l.setBackgroundColor(Color.rgb(244,247,251));l.setLayoutDirection(android.view.View.LAYOUT_DIRECTION_RTL);return l;}
  private TextView tv(String s,float sz,boolean bold){TextView t=new TextView(this);t.setText(s);t.setTextSize(sz);t.setTextColor(Color.rgb(18,36,58));if(bold)t.setTypeface(null,android.graphics.Typeface.BOLD);t.setPadding(0,16,0,16);return t;}
  private Button btn(String s,String target,LinearLayout l){Button b=new Button(this);b.setText(s);b.setOnClickListener(v->show(target,true));l.addView(b);return b;}
  private void show(String screen,boolean push){if(push)stack.push(screen);LinearLayout l=root();
    if(!"home".equals(screen)){Button back=new Button(this);back.setText("← رجوع");back.setOnClickListener(v->onBackPressed());l.addView(back);}
    switch(screen){
      case "branches": l.addView(tv("الفروع",26,true));
        l.addView(tv("1. أبوتميم للهواتف الذكية — المنصورة، شارع السجن، جولة العمري، أمام مستوصف السلام\n777057748 / واتساب 770937093",16,false));
        l.addView(tv("2. جلاكسي فون للهواتف الذكية — البساتين، السوق\n777060766 / واتساب 770937093",16,false));
        l.addView(tv("3. أبوتميم للتجارة — دار سعد، البساتين، السوق\n771497714 / واتساب 770937093",16,false));break;
      case "service": l.addView(tv("مركز الصيانة والبرمجة",26,true));
        l.addView(tv("استلام جهاز، تشخيص، موافقة العميل، إسناد فني، فحص جودة، جاهز، تسليم.\nالبرمجة تتطلب إثبات ملكية وموافقة وخيار نسخ احتياطي وإقرار مخاطر فقد البيانات.",16,false));break;
      case "inventory": l.addView(tv("المخزون وIMEI",26,true));
        l.addView(tv("كتالوج، أرصدة كل فرع منفصلة، وحدات IMEI وخط زمني، مشتريات، تحويلات بتأكيد مسح، وجرد بالباركود.",16,false));break;
      case "pos": l.addView(tv("نقطة البيع POS",26,true));
        l.addView(tv("بيع، تعليق سلة، دفع مقسّم بعملات منفصلة YER/SAR/USD، تقسيط، مرتجع واستبدال، ضمان، وورديات. الأسعار تُدخل من المحل ولا تُخترع.",16,false));break;
      case "customer": l.addView(tv("ملف العميل 360°",26,true));
        l.addView(tv("مبيعات وتقسيط وأوامر صيانة وبرمجة وضمان لكل عميل داخل فرعه فقط، بمجاميع منفصلة لكل عملة.",16,false));break;
      case "accounting": l.addView(tv("المحاسبة والتقارير",26,true));
        l.addView(tv("دفتر أستاذ مزدوج بعملات منفصلة YER/SAR/USD وسعر صرف تاريخي، مصروفات وديون ورواتب وتسويات فروع ولوحة تقارير. كل فرع منفصل.",16,false));break;
      case "growth": l.addView(tv("المتجر والمزامنة والذكاء",26,true));
        l.addView(tv("متجر عام RTL بطلبات واتساب لكل فرع، مزامنة أوفلاين مع كشف التعارضات، مساعد ذكي، وترحيل بيانات قديمة. لا أسعار مخترعة.",16,false));break;
      case "about": l.addView(tv("حول المشروع",26,true));
        l.addView(tv("مشروع تأسيسي مستقل v6.1.1. لا يتصل بعد بخادم إنتاج؛ ربط API وتسجيل الدخول في المرحلة التالية بموافقتك.",16,false));break;
      default: l.addView(tv("أبوتميم — منظومة التأسيس",28,true));
        l.addView(tv("الإصدار 6.1.1 — موحّد: صيانة وبرمجة وCRM ومتجر ومزامنة ومحاسبة وPOS",15,false));
        btn("الفروع","branches",l);btn("مركز الصيانة والبرمجة","service",l);btn("المخزون وIMEI","inventory",l);btn("نقطة البيع POS","pos",l);btn("ملف العميل","customer",l);btn("المحاسبة والتقارير","accounting",l);btn("المتجر والمزامنة والذكاء","growth",l);btn("حول المشروع","about",l);
    }
    ScrollView s=new ScrollView(this);s.addView(l);setContentView(s);}
  public void onBackPressed(){
    if(!stack.isEmpty()){stack.pop();show(stack.isEmpty()?"home":stack.peek(),false);return;}
    long now=System.currentTimeMillis();
    if(now-lastBack<2000){super.onBackPressed();}else{lastBack=now;Toast.makeText(this,"اضغط رجوع مرة أخرى للخروج",Toast.LENGTH_SHORT).show();}
  }
}
