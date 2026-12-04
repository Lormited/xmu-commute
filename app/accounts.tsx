import { useState } from 'react';
import { router, useNavigation } from 'expo-router';
import { useDemo } from '@/demo-context';
import { Button, DetailScreen, Note, RowGroup, SettingRow } from '@/ui';

export default function Accounts() {
  const { data, login, selectAccount } = useDemo();
  const navigation = useNavigation();
  const [busy, setBusy] = useState(false);
  const disabled = busy || data.loggingIn;
  async function choose(id?: number) {
    if (disabled) return;
    setBusy(true);
    const ok = id === undefined ? await login() : await selectAccount(id);
    setBusy(false);
    if (ok && navigation.isFocused()) router.dismissTo('/');
  }
  return <DetailScreen title="账号切换">
    <RowGroup>{data.accounts.map((account, index) =>
      <SettingRow key={account.lntId} haptic disabled={disabled} icon="person-outline" title={account.name || account.studentNumber} value={account.lntId === data.account?.lntId ? '当前账号' : account.studentNumber} last={index === data.accounts.length - 1} onPress={() => void choose(account.lntId)} />
    )}</RowGroup>
    {data.message && <Note tone="warning">{data.message}</Note>}
    <Button label="添加账号" busy={disabled} onPress={() => choose()} />
  </DetailScreen>;
}
