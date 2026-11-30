import { useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { useDemo } from '@/demo-context';
import { Button, DetailScreen, Note, RowGroup, SettingRow, s } from '@/ui';

export default function Accounts() {
  const { data, login, selectAccount, removeAccount } = useDemo();
  const [removing, setRemoving] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const disabled = busy || data.loggingIn;
  async function choose(id?: number) {
    if (disabled) return;
    setBusy(true);
    const ok = id === undefined ? await login() : await selectAccount(id);
    setBusy(false);
    if (ok) router.dismissTo('/');
  }
  async function remove() {
    if (removing === null || disabled) return;
    setBusy(true);
    const ok = await removeAccount(removing);
    setBusy(false);
    if (ok) setRemoving(null);
  }
  return <DetailScreen title="账号管理">
    {data.accounts.map(account => <RowGroup key={account.lntId}>
      <SettingRow icon="person-outline" title={account.name || account.studentNumber} value={account.lntId === data.account?.lntId ? '当前账号' : account.studentNumber} onPress={() => void choose(account.lntId)} />
      <SettingRow icon="trash-outline" title="移除账号" danger last onPress={() => { if (!disabled) setRemoving(account.lntId); }} />
    </RowGroup>)}
    {data.message && <Note tone="warning">{data.message}</Note>}
    {removing !== null && <View style={s.detailBox}>
      <Text style={s.cardTitle}>移除账号？</Text>
      <Text style={s.body}>清除该账号的本机学习数据与学校会话。</Text>
      <Button label="确认移除" busy={busy} onPress={remove} />
      <Button secondary label="取消" onPress={() => setRemoving(null)} />
    </View>}
    <Button label="添加账号" busy={disabled} onPress={() => choose()} />
  </DetailScreen>;
}
