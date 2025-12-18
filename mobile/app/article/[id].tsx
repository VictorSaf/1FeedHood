import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, ActivityIndicator, Linking } from 'react-native';
import { useLocalSearchParams } from 'expo-router';

const API = process.env.EXPO_PUBLIC_API || 'http://localhost:3000';

type Article = any;

export default function ArticleDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [data, setData] = useState<Article | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${API}/articles/${id}`);
        if (res.ok) setData(await res.json());
      } finally { setLoading(false); }
    })();
  }, [id]);

  if (loading) return <View style={{ flex:1, alignItems:'center', justifyContent:'center', backgroundColor:'#09090b' }}><ActivityIndicator color="#fff"/></View>;
  if (!data) return <View style={{ flex:1, alignItems:'center', justifyContent:'center', backgroundColor:'#09090b' }}><Text style={{ color:'#fff' }}>Not found</Text></View>;

  return (
    <ScrollView style={{ flex:1, backgroundColor:'#09090b' }} contentContainerStyle={{ padding:16 }}>
      <Text style={{ color:'#fff', fontSize:18, marginBottom:8 }}>{data.title}</Text>
      <Text style={{ color:'#a1a1aa', fontSize:12, marginBottom:12 }}>Source: {data.source_domain || '-'} · {data.published_at ?? ''}</Text>
      <Text style={{ color:'#e4e4e7', fontSize:14, marginBottom:12 }}>{data.summary_15w}</Text>
      <Text style={{ color:'#d4d4d8', fontSize:14, lineHeight:20 }}>{data.explanation_plain}</Text>
      {data.canonical_url ? (
        <Text onPress={()=> Linking.openURL(data.canonical_url)} style={{ color:'#60a5fa', marginTop:16 }}>Open source</Text>
      ): null}
    </ScrollView>
  );
}
