import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Directory } from 'expo-file-system';
import { useLocalSearchParams } from 'expo-router';
import { useDemo } from '@/demo-context';
import { fullTodoDeadline, todoFixtures } from '@/demo-data';
import { downloadableHomeworkUpload, homeworkText, todoDetail, type HomeworkUpload } from '@/learning';
import { schoolLearning } from '@/school-reminder-device';
import { DetailScreen, Icon, Note, c, s } from '@/ui';

function attachmentSize(bytes: number) {
  const megabytes = bytes >= 1024 * 1024;
  if (bytes > 0 && bytes < 11) return '<0.01 KB';
  return `${Number((bytes / (megabytes ? 1024 * 1024 : 1024)).toFixed(2))} ${megabytes ? 'MB' : 'KB'}`;
}

export default function TodoDetail() {
  const { id, accountId } = useLocalSearchParams<{ id: string; accountId?: string }>();
  const { state, real, data } = useDemo();
  const [downloading, setDownloading] = useState(false);
  const [downloadMessage, setDownloadMessage] = useState('');
  const schoolTodo = real ? todoDetail(data, id, accountId) : undefined;
  const demoTodo = real ? undefined : todoFixtures(state.longText).find(item => item.id === id);
  const todo = real ? schoolTodo : demoTodo && { ...demoTodo, deadline: fullTodoDeadline(demoTodo.endTime) };
  const detail = schoolTodo?.detail;
  async function download(upload: HomeworkUpload) {
    setDownloading(true);
    setDownloadMessage('');
    try {
      const directory = await Directory.pickDirectoryAsync();
      const bytes = await schoolLearning.readHomeworkUpload(id, accountId, upload.reference_id);
      const name = upload.name.replace(/[\\/\u0000-\u001f]/g, '_').trim();
      if (!name || name === '.' || name === '..') throw Error('INVALID_RESPONSE');
      if (directory.list().some(item => item.name === name)) throw Error('INVALID_RESPONSE');
      const file = directory.createFile(name, 'application/octet-stream');
      try { await file.write(bytes); }
      catch (error) { file.delete(); throw error; }
      setDownloadMessage('附件已保存');
    } catch { setDownloadMessage('附件未保存'); }
    finally { setDownloading(false); }
  }
  if (!state.loggedIn || !todo) return <DetailScreen title="作业详情"><Note>这项作业当前不可用。</Note></DetailScreen>;
  return <DetailScreen title="作业详情">
    <Text selectable style={s.title}>{todo.title}</Text><Text selectable style={s.body}>{todo.course}</Text>
    <View style={s.detailBox}>
      <View style={s.detailLine}><Text style={s.small}>截止时间</Text><Text selectable style={s.rowLabel}>{todo.deadline ?? '未设置截止时间'}</Text></View>
    </View>
    <View style={s.detailBox}><Text style={s.small}>附件</Text>
      {!detail?.uploads.length && <Text style={s.rowLabel}>{detail ? '无附件' : '暂不可用'}</Text>}
      {detail?.uploads.map(upload => <View key={upload.reference_id} style={[s.between, { gap: 12 }]}>
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}><Text selectable style={s.rowLabel}>{upload.name}</Text><Text style={s.small}>{attachmentSize(upload.size)}</Text></View>
        {downloadableHomeworkUpload(upload) ? <Pressable accessibilityRole="button" accessibilityLabel={`下载 ${upload.name}`} disabled={downloading || !data.authenticated} onPress={() => void download(upload)} style={[s.inline, { minHeight: 44, gap: 5, opacity: downloading || !data.authenticated ? 0.5 : 1 }]}>
          <Icon name="download-outline" color={c.accent} size={20} /><Text style={s.actionText}>{downloading ? '下载中…' : '下载'}</Text>
        </Pressable> : <Text style={s.small}>不可下载</Text>}
      </View>)}
      {!!downloadMessage && <Text style={s.small}>{downloadMessage}</Text>}
    </View>
    <View style={s.detailBox}><Text style={s.small}>正文</Text><Text selectable style={s.rowLabel}>{detail ? homeworkText(detail.description) || '无正文' : '暂不可用'}</Text></View>
  </DetailScreen>;
}
