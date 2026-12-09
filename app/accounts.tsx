import { useState } from 'react';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useDemo } from '@/demo-context';
import { DEMO_STUDENT_ID } from '@/demo-data';
import { Button, Choice, Note, RowGroup, SettingRow, SheetScreen } from '@/ui';

export default function Accounts() {
  const { data, state, real, login, logout, selectAccount } = useDemo();
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const removing = mode === 'logout';
  const navigation = useNavigation();
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const accounts = real ? data.accounts : state.loggedIn ? [{ lntId: 0, name: '林同学', studentNumber: DEMO_STUDENT_ID }] : [];
  const selectedIds = selected.filter(id => accounts.some(account => account.lntId === id));
  const disabled = busy || (real && data.loggingIn);
  async function choose(id?: number) {
    if (disabled) return;
    setBusy(true);
    const ok = id === undefined ? await login() : real ? await selectAccount(id) : true;
    setBusy(false);
    if (ok && navigation.isFocused()) router.dismissTo('/');
  }
  async function confirm() {
    if (disabled || !selectedIds.length) return;
    setBusy(true);
    const ok = await logout(selectedIds);
    setBusy(false);
    if (ok && navigation.isFocused()) router.back();
  }
  return <SheetScreen title={removing ? '退出账号' : '切换账号'} height={Math.min(620, 228 + accounts.length * 68)}>
    {removing ? <>
      {accounts.map(account => <Choice key={account.lntId} multiple title={account.name || account.studentNumber} description={account.studentNumber}
        selected={selectedIds.includes(account.lntId)} onPress={() => {
          if (!disabled) setSelected(selectedIds.includes(account.lntId) ? selectedIds.filter(id => id !== account.lntId) : [...selectedIds, account.lntId]);
        }} />)}
      <Note>退出所选账号并清除其本机学习数据与学校会话。</Note>
      <Button label="确定" busy={disabled} disabled={!selectedIds.length} onPress={confirm} />
    </> : <>
      {accounts.length > 0 && <RowGroup>{accounts.map((account, index) =>
        <SettingRow key={account.lntId} haptic disabled={disabled} icon="person-outline" title={account.name || account.studentNumber} value={!real || account.lntId === data.account?.lntId ? '当前账号' : account.studentNumber} last={index === accounts.length - 1} onPress={() => void choose(account.lntId)} />
      )}</RowGroup>}
      <Button haptic label="新增账号" busy={disabled} onPress={() => choose()} />
    </>}
    {real && data.message && <Note tone="warning">{data.message}</Note>}
  </SheetScreen>;
}
