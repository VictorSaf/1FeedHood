import React, { useEffect, useState } from 'react';
import { View, FlatList, Text, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';

const API = process.env.EXPO_PUBLIC_API || 'http://localhost:3000';

type FeedItem = {
  id: number;
  title: string;
  published_at: string | null;
  category: string | null;
  instruments: { symbol: string; mic: string | null }[];
  signal: 'buy' | 'sell' | 'neutral' | null;
  confidence: number | null;
  source: string | null;
};

export default function Feed() {
  const [items, setItems] = useState<FeedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const router = useRouter();

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${API}/feed`);
        const data = await res.json();
        setItems(data.items || []);
      } catch (e) {
        console.error(e);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  if (loading) return <View style={{ flex:1, alignItems:'center', justifyContent:'center', backgroundColor:'#09090b' }}><ActivityIndicator color="#fff"/></View>;

  return (
    <View style={{ flex:1, backgroundColor:'#09090b', padding:12 }}>
      <FlatList
        data={items}
        keyExtractor={(x)=>String(x.id)}
        renderItem={({item})=> (
          <TouchableOpacity onPress={()=> router.push(`/article/${item.id}`)} style={{ marginBottom:12, backgroundColor:'#18181b', borderRadius:12, padding:12, borderWidth:1, borderColor:'#27272a' }}>
            <Text style={{ color:'#e4e4e7', fontSize:16, marginBottom:8 }}>{item.title}</Text>
            <View style={{ flexDirection:'row', flexWrap:'wrap', gap:8 }}>
              <Text style={{ color:'#a1a1aa', fontSize:12 }}>Source: {item.source || '-'}</Text>
              <Text style={{ color:'#a1a1aa', fontSize:12 }}>Category: {item.category || '-'}</Text>
              <Text style={{ color: item.signal==='buy'?'#10b981': item.signal==='sell'?'#ef4444':'#a1a1aa', fontSize:12 }}>Signal: {item.signal || 'neutral'}</Text>
              <Text style={{ color:'#a1a1aa', fontSize:12 }}>Conf: {item.confidence?.toFixed?.(2) ?? '-'}</Text>
            </View>
            <View style={{ flexDirection:'row', marginTop:6, flexWrap:'wrap' }}>
              {item.instruments?.slice(0,3).map((ins, idx)=> (
                <View key={idx} style={{ backgroundColor:'#27272a', paddingHorizontal:8, paddingVertical:4, borderRadius:8, marginRight:6, marginBottom:6 }}>
                  <Text style={{ color:'#fff', fontSize:12 }}>{ins.symbol}{ins.mic?`·${ins.mic}`:''}</Text>
                </View>
              ))}
            </View>
          </TouchableOpacity>
        )}
      />
    </View>
  );
}
