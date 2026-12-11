import { Text } from 'react-native';
import { useLearning } from '@/learning-context';
import { listStyles } from '@/style-options';
import { Choice, RowGroup, SheetScreen, TodoRow, s } from '@/ui';

export default function ListStyles() {
  const { data, setSettings, todos } = useLearning();
  const examples = todos.slice(0, 3);
  return <SheetScreen title="作业样式" height={610}>
    {(Object.keys(listStyles) as (keyof typeof listStyles)[]).map(value => <Choice key={value} title={listStyles[value]} selected={data.listStyle === value} onPress={() => void setSettings({ listStyle: value })} />)}
    <Text style={[s.sectionTitle, { marginTop: 16, marginBottom: 4 }]}>预览</Text>
    <RowGroup>{examples.length ? examples.map((todo, index) => <TodoRow preview key={todo.id} todo={todo} last={index === examples.length - 1} />) : <TodoRow preview last />}</RowGroup>
  </SheetScreen>;
}
