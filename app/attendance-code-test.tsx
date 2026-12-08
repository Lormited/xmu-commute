import { useState } from 'react';
import * as Crypto from 'expo-crypto';
import '@/runtime-logs';
import { type AttendanceCodeQueryError, queryAttendanceCodeTest, uploadAttendanceCodeTest } from '@/attendance-code';
import { Button, DetailScreen, Note } from '@/ui';

type QueryMessage = {
  tone: 'success' | 'warning';
  text: string;
};

export default function AttendanceCodeTest() {
  const [record] = useState(() => ({
    id: Crypto.randomUUID(),
    courseName: '演示课程',
    attendanceStartAt: new Date().toISOString(),
  }));
  const [uploading, setUploading] = useState(false);
  const [querying, setQuerying] = useState(false);
  const [message, setMessage] = useState<QueryMessage | null>(null);

  async function upload() {
    setUploading(true);
    try {
      await uploadAttendanceCodeTest(record);
    } catch {
    } finally {
      setUploading(false);
    }
  }

  async function query() {
    setQuerying(true);
    setMessage(null);
    try {
      const code = await queryAttendanceCodeTest(record.id);
      setMessage({ tone: 'success', text: `查询结果：${code}` });
    } catch (error) {
      const failure = error as AttendanceCodeQueryError;
      const text = failure.code === 'NETWORK'
        ? '网络连接失败，请检查网络后重试'
        : failure.code === 'HTTP_ERROR' && failure.httpStatus === 404
          ? '没有找到对应的测试记录'
          : '签到码服务异常，请稍后重试';
      setMessage({ tone: 'warning', text });
    } finally {
      setQuerying(false);
    }
  }

  return <DetailScreen title="签到码服务测试">
    <Note>每次进入生成独立演示记录，固定写入 0000。不会读取或上传真实签到数据。</Note>
    <Button disabled={uploading || querying} label="上传测试码" onPress={() => void upload()} />
    <Button secondary busy={querying} disabled={uploading} label="查询测试码" onPress={() => void query()} />
    {message && <Note tone={message.tone}>{message.text}</Note>}
  </DetailScreen>;
}
