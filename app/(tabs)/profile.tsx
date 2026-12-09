import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { useDemo } from '@/demo-context';
import { DEMO_STUDENT_ID } from '@/demo-data';
import { Badge, Button, Glass, Icon, RowGroup, Screen, SettingRow, Tap, c, s } from '@/ui';
export default function Profile() {
  const { state, real, data, login, logout } = useDemo();
  const [confirmLogout, setConfirmLogout] = useState<'cleanup' | 'reminders' | null>(null);
  const cleanup = real && !data.account && data.metadataRestoreFailed;
  const reminderCleanup = real && !cleanup && data.reminderCleanupFailed;
  const logoutTarget = cleanup ? 'cleanup' : reminderCleanup ? 'reminders' : null;
  const logoutTitle = cleanup ? '清除学校登录数据' : '清理其他账号提醒数据';
  useEffect(() => { setConfirmLogout(null); }, [logoutTarget]);
  const original = state.accountCardStyle === 'original';
  const number = real ? data.account?.studentNumber || '学校账号' : DEMO_STUDENT_ID;
  const studentNumber = <Text selectable accessibilityLabel={state.loggedIn ? '学号，' + number : undefined} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ fontSize: original ? 22 : 24, lineHeight: 32, color: c.ink, fontWeight: '600', letterSpacing: 0.2, fontVariant: ['tabular-nums'] }}>{state.loggedIn ? number : '未登录'}</Text>;
  const name = <Text style={{ fontSize: 13, lineHeight: 20, color: c.muted }}>{real ? data.account?.name : '林同学'}</Text>;
  const badge = <Badge>{real ? '学校账号' : '演示账号'}</Badge>;
  return <Screen tab title="我的" allowRefresh={false} headerAction={<Tap haptic label="设置" onPress={() => router.push('/settings')} style={[s.iconButton, { backgroundColor: 'transparent' }]}><Icon name="settings-outline" size={23} /></Tap>}>
    <Glass style={{ marginHorizontal: 24, padding: 24, gap: 28, minHeight: 170, justifyContent: 'space-between' }}>
      <View style={[s.between, { gap: 12 }]}>
        {original ? <View style={{ flex: 1, minWidth: 0 }}>{studentNumber}</View> : <Icon name="sparkles-outline" size={32} color="#9d86ae" />}
        {original ? <Icon name="sparkles-outline" size={28} color="#9d86ae" /> : state.loggedIn && badge}
      </View>
      {original ? state.loggedIn && <View style={s.between}>{name}{badge}</View> : <View style={{ gap: 6 }}>{studentNumber}{state.loggedIn && name}</View>}
      {!state.loggedIn && <Button label="学校统一登录" busy={real && data.loggingIn} onPress={async () => { const ok = await login(); if (real && ok) router.dismissTo('/'); return ok; }} />}
    </Glass>
    <View style={{ marginHorizontal: 24, marginTop: 28 }}><RowGroup>
      {real && <SettingRow haptic icon="calendar-outline" title="考试安排" onPress={() => router.push('/exams')} />}
      <SettingRow haptic icon="time-outline" title="历史签到" onPress={() => router.push('/history')} />
      {logoutTarget !== null && <SettingRow haptic icon="trash-outline" title={logoutTitle} danger onPress={() => setConfirmLogout(logoutTarget)} />}
      <SettingRow haptic icon="people-outline" title="切换账号" disabled={real && data.loggingIn} onPress={() => router.push('/accounts')} />
      <SettingRow haptic icon="log-out-outline" title="退出账号" disabled={real ? data.loggingIn || !data.accounts.length : !state.loggedIn} danger onPress={() => router.push({ pathname: '/accounts', params: { mode: 'logout' } })} />
      <SettingRow haptic icon="information-circle-outline" title="关于" last onPress={() => router.push('/about')} />
    </RowGroup>
    {logoutTarget !== null && confirmLogout === logoutTarget && <View style={[s.detailBox, { marginTop: 16 }]}><Text style={s.cardTitle}>{logoutTitle}？</Text><Text style={s.body}>{cleanup ? '清除无法读取的本机登录数据。' : reminderCleanup ? '重试清理其他账号遗留的提醒数据。' : real ? '清除当前账号的本机学习数据与学校会话。' : '清除本次演示身份与签到记录。'}</Text><Button label={reminderCleanup ? "确认清理" : "确认退出"} busy={real && data.loggingIn} onPress={async () => { if (await logout()) setConfirmLogout(null); }} /><Button secondary label="取消" onPress={() => setConfirmLogout(null)} /></View>}
    </View>
    {!real && <Text style={[s.small, { textAlign: 'center', marginTop: 28 }]}>交互原型 · 虚构数据</Text>}
  </Screen>;
}
