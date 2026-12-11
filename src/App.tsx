import { useEffect, useState } from "react";
import "./App.css";
import {
  Calendar as CalendarIcon, Clock, Inbox, Banknote, Settings,
  Users, BarChart2, LogOut, ClipboardList, History, Coffee, NotebookPen, Calculator, type LucideIcon,
} from "lucide-react";
import { ROLE_LABEL, type User } from "./types";
import {
  countAwaitingAdmin,
  flushCafeSales,
  openOrderCount,
  unsentCafeSalesCount,
  pendingCafeOrdersCount,
  pendingEventApprovalsForUser,
  pendingRequestsForUser,
  pendingRequestsSentByUser,
} from "./store";
import Calendar from "./components/Calendar";
import AvailabilityView from "./components/Availability";
import OwnerMembers from "./components/OwnerMembers";
import OwnerTasks from "./components/OwnerTasks";
import Payments from "./components/Payments";
import Requests from "./components/Requests";
import MyPay from "./components/MyPay";
import WorkHistory from "./components/WorkHistory";
import ProfileSettings from "./components/ProfileSettings";
import CafeOrders from "./components/CafeOrders";
import CafeReports from "./components/CafeReports";
import CafeRegister from "./components/CafeRegister";
import { useCancelNotices } from "./lib/cancelNotices";
import { useMailNotices } from "./lib/mailNotices";
import MailNoticeBanner from "./components/MailNoticeBanner";

type Tab =
  | "calendar"
  | "availability"
  | "requests"
  | "mypay"
  | "settings"
  | "search"
  | "members"
  | "payments"
  | "tasks"
  | "cafeOrders"
  | "cafeReports"
  | "register"
  | "history";

export default function App({
  me,
  orgId,
  orgName,
  orgTheme,
  onLogout,
}: {
  me: User;
  orgId: string;
  orgName: string;
  orgTheme: string;
  onLogout: () => void;
}) {
  const [user, setUser] = useState<User>(me);
  const [tab, setTab] = useState<Tab>("calendar");

  const isOwner = user.role === "owner";
  const isCafeManager = user.role === "cafe_manager";

  // 送れていないレジの会計は、どのタブを開いていても自動で送り直す（起動時・通信の復帰時・30秒ごと）
  const [, setFlushTick] = useState(0);
  useEffect(() => {
    if (!isCafeManager) return;
    const flush = () => {
      const before = unsentCafeSalesCount();
      if (before === 0) return;
      flushCafeSales().then(() => {
        if (unsentCafeSalesCount() !== before) setFlushTick((t) => t + 1);
      });
    };
    flush();
    const timer = setInterval(flush, 30000);
    window.addEventListener("online", flush);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", flush);
    };
  }, [isCafeManager]);
  const unsentSales = isCafeManager ? unsentCafeSalesCount() : 0;
  const openOrders = isCafeManager ? openOrderCount() : 0;
  // 予約キャンセルで「シフトがなくなりました」の通知（スタッフは承認待ち、管理者は未承認の人数をバッジに出す）
  const { notices: cancelNotices, reload: reloadNotices } = useCancelNotices(true);
  const unackedNotices = cancelNotices.filter((n) => !n.ackedAt).length;
  // 予約メール連携のお知らせ（オーナーだけ）：要確認と、新しい予約。新しい予約が入ったら予約の表示も更新する
  const { notices: mailNotices, reservationsVersion, reload: reloadMailNotices } = useMailNotices(isOwner);
  const mailReviewCount = mailNotices.filter((n) => n.result === "review").length;
  const pendingCount = isOwner ? 0 : pendingRequestsForUser(user.id).length + unackedNotices;
  const payCount = isOwner ? 0 : pendingEventApprovalsForUser(user.id).length;
  const taskCount = isOwner ? pendingRequestsSentByUser(user.id) + unackedNotices : 0;
  const awaitingCount = isOwner ? countAwaitingAdmin() : 0;
  const cafeOrderCount = isOwner ? pendingCafeOrdersCount() : 0;
  const tabs: {
    key: Tab;
    label: string;
    icon: LucideIcon;
    ownerOnly?: boolean;
    memberOnly?: boolean;
    cafeOnly?: boolean;
    cafeManagerOnly?: boolean;
  }[] = [
    { key: "calendar", label: "カレンダー", icon: CalendarIcon },
    {
      key: "register",
      label: `レジ${
        unsentSales > 0 || openOrders > 0
          ? `（${[openOrders > 0 && `未完成${openOrders}`, unsentSales > 0 && `未送信${unsentSales}`]
              .filter(Boolean)
              .join("・")}）`
          : ""
      }`,
      icon: Calculator,
      cafeManagerOnly: true,
    },
    {
      key: "cafeOrders",
      label: `カフェの発注${cafeOrderCount > 0 ? `（${cafeOrderCount}）` : ""}`,
      icon: Coffee,
      cafeOnly: true,
    },
    { key: "cafeReports", label: "カフェ日報", icon: NotebookPen, cafeOnly: true },
    { key: "availability", label: "稼働日設定", icon: Clock, memberOnly: true },
    {
      key: "requests",
      label: `受けた依頼${pendingCount > 0 ? `（${pendingCount}）` : ""}`,
      icon: Inbox,
      memberOnly: true,
    },
    {
      key: "mypay",
      label: `報酬${payCount > 0 ? `（${payCount}）` : ""}`,
      icon: Banknote,
      memberOnly: true,
    },
    { key: "history", label: "稼働履歴", icon: History, memberOnly: true },
    {
      key: "tasks",
      label: `依頼管理${taskCount > 0 ? `（${taskCount}）` : ""}`,
      icon: ClipboardList,
      ownerOnly: true,
    },
    {
      key: "payments",
      label: `支払い集計${awaitingCount > 0 ? `（${awaitingCount}）` : ""}`,
      icon: BarChart2,
      ownerOnly: true,
    },
    { key: "history", label: "稼働履歴", icon: History, ownerOnly: true },
    { key: "members", label: "メンバー管理", icon: Users, ownerOnly: true },
    { key: "settings", label: `設定${mailReviewCount > 0 ? `（${mailReviewCount}）` : ""}`, icon: Settings },
  ];

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-left">
          <span className="logo"><span className="logo-dot" />{orgName || "宿ぽっぽや"}</span>
        </div>
        <div className="topbar-right">
          <span className="user-badge">
            {user.name}
            <span className={`role ${user.role}`}>{ROLE_LABEL[user.role]}</span>
          </span>
          <button className="ghost" onClick={onLogout}>
            <LogOut size={13} strokeWidth={2} />
            <span className="logout-text">ログアウト</span>
          </button>
        </div>
      </header>

      <nav className="tabs">
        {tabs
          .filter(
            (t) =>
              (!t.ownerOnly || isOwner) &&
              (!t.memberOnly || !isOwner) &&
              (!t.cafeOnly || isOwner || isCafeManager) &&
              (!t.cafeManagerOnly || isCafeManager)
          )
          .map((t) => (
            <button
              key={t.key}
              className={tab === t.key ? "active" : ""}
              onClick={() => setTab(t.key)}
            >
              <t.icon size={13} strokeWidth={2} />
              {t.label}
            </button>
          ))}
      </nav>

      <main className="content">
        {tab === "calendar" && isOwner && (
          <MailNoticeBanner
            notices={mailNotices}
            onOpenSettings={() => setTab("settings")}
            onChanged={reloadMailNotices}
          />
        )}
        {tab === "calendar" && (
          <Calendar
            key={reservationsVersion}
            me={user}
            onOpenRequests={() => setTab("requests")}
            onOpenMyPay={() => setTab("mypay")}
            onOpenPayments={() => setTab("payments")}
          />
        )}
        {tab === "availability" && !isOwner && <AvailabilityView me={user} />}
        {tab === "requests" && !isOwner && <Requests me={user} cancelNotices={cancelNotices} onNoticesChanged={reloadNotices} />}
        {tab === "mypay" && !isOwner && <MyPay me={user} />}
        {tab === "history" && <WorkHistory me={user} />}
        {tab === "settings" && (
          <ProfileSettings
            me={user}
            orgId={orgId}
            orgTheme={orgTheme}
            onUpdated={(u) => setUser(u)}
          />
        )}
        {tab === "members" && isOwner && <OwnerMembers />}
        {tab === "payments" && isOwner && <Payments />}
        {tab === "tasks" && isOwner && <OwnerTasks me={user} cancelNotices={cancelNotices} />}
        {tab === "cafeOrders" && (isOwner || isCafeManager) && <CafeOrders me={user} />}
        {tab === "cafeReports" && (isOwner || isCafeManager) && <CafeReports me={user} />}
        {tab === "register" && isCafeManager && <CafeRegister me={user} onSalesChange={() => setFlushTick((t) => t + 1)} />}
      </main>
    </div>
  );
}
