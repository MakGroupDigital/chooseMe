package com.chooseme.app;

import java.io.*;
import java.nio.*;

/** Local, bounded linear PCM. No device inputs, network or musical synthesis. */
final class LocalAudioPcm {
    static final int RATE = 48000, CHANNELS = 2, FRAME_BYTES = 4;
    static final int MAX_SECONDS=300;
    static int frames(double seconds) {
        if (!Double.isFinite(seconds)||seconds<0||seconds>MAX_SECONDS) throw new IllegalArgumentException("DURATION_INVALID");
        return (int)Math.round(seconds*RATE);
    }
    static short mix(short original, short music, double originalGain, double musicGain) {
        if(!Double.isFinite(originalGain)||!Double.isFinite(musicGain)||originalGain<0||originalGain>1||musicGain<0||musicGain>1)throw new IllegalArgumentException("GAIN_INVALID");
        long value=Math.round(original*originalGain+music*musicGain);
        return (short)Math.max(Short.MIN_VALUE,Math.min(Short.MAX_VALUE,value));
    }
    static short sample(ByteBuffer bytes,int frame,int channel,int channels,int encoding) {
        final int sourceChannel=channels==1?0:channel;
        final int index=frame*channels+sourceChannel;
        if(encoding==2)return bytes.getShort(index*2);
        if(encoding==4){float x=bytes.getFloat(index*4);if(!Float.isFinite(x))x=0;return (short)Math.round(Math.max(-1f,Math.min(32767f/32768f,x))*32768f);}
        throw new IllegalArgumentException("PCM_ENCODING");
    }
    /** Linearly interpolate onto a fixed 48 kHz stereo timeline. */
    static byte[] resample(ByteBuffer source,int sourceRate,int channels,int encoding,int targetCount) {
        if(sourceRate<8000||sourceRate>192000||channels<1||channels>2||targetCount<0||targetCount>RATE*10)throw new IllegalArgumentException("PCM_FORMAT");
        ByteBuffer input=source.slice().order(ByteOrder.LITTLE_ENDIAN);
        int sampleBytes=encoding==2?2:encoding==4?4:0;
        if(sampleBytes==0||input.remaining()%(sampleBytes*channels)!=0)throw new IllegalArgumentException("PCM_FORMAT");
        int sourceFrames=input.remaining()/(sampleBytes*channels);
        if(sourceFrames==0||targetCount==0)return new byte[0];
        ByteBuffer out=ByteBuffer.allocate(targetCount*FRAME_BYTES).order(ByteOrder.LITTLE_ENDIAN);
        for(int i=0;i<targetCount;i++){
            double position=Math.min(sourceFrames-1,(double)i*sourceRate/RATE);
            int left=(int)position,right=Math.min(sourceFrames-1,left+1); double frac=position-left;
            for(int c=0;c<2;c++){
                short a=sample(input,left,c,channels,encoding),b=sample(input,right,c,channels,encoding);
                out.putShort((short)Math.round(a+(b-a)*frac));
            }
        }
        return out.array();
    }
    static void writeWav(File raw,File wav,int frameCount)throws IOException{
        long bytes=(long)frameCount*FRAME_BYTES;
        if(raw.length()!=bytes||bytes>Integer.MAX_VALUE-44)throw new IOException("PCM_LENGTH");
        try(OutputStream out=new BufferedOutputStream(new FileOutputStream(wav));InputStream in=new BufferedInputStream(new FileInputStream(raw))){
            ByteBuffer header=ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN);
            header.put(new byte[]{'R','I','F','F'}).putInt((int)bytes+36).put(new byte[]{'W','A','V','E','f','m','t',' '})
                .putInt(16).putShort((short)1).putShort((short)CHANNELS).putInt(RATE).putInt(RATE*FRAME_BYTES)
                .putShort((short)FRAME_BYTES).putShort((short)16).put(new byte[]{'d','a','t','a'}).putInt((int)bytes);
            out.write(header.array());
            byte[] buffer=new byte[65536];for(int n;(n=in.read(buffer))!=-1;)out.write(buffer,0,n);
        }
    }
    /** Random-access bounded PCM input; silence only outside actual selected intervals. */
    static byte[] mixFrames(RandomAccessFile original,RandomAccessFile music,int outputStart,int count,int musicStart,int musicLength,double originalGain,double musicGain)throws IOException{
        if(outputStart<0||count<0||count>RATE||musicStart<0||musicLength<0)throw new IOException("RANGE");
        byte[] left=new byte[count*FRAME_BYTES],right=new byte[count*FRAME_BYTES];
        readAt(original,(long)outputStart*FRAME_BYTES,left,left.length);
        int active=Math.max(0,Math.min(count,musicLength-outputStart));
        if(active>0)readAt(music,(long)(musicStart+outputStart)*FRAME_BYTES,right,active*FRAME_BYTES);
        ByteBuffer a=ByteBuffer.wrap(left).order(ByteOrder.LITTLE_ENDIAN),b=ByteBuffer.wrap(right).order(ByteOrder.LITTLE_ENDIAN);
        ByteBuffer out=ByteBuffer.allocate(left.length).order(ByteOrder.LITTLE_ENDIAN);
        while(a.hasRemaining())out.putShort(mix(a.getShort(),b.getShort(),originalGain,musicGain));
        return out.array();
    }
    private static void readAt(RandomAccessFile file,long offset,byte[] out,int limit)throws IOException{
        if(file==null||offset>=file.length())return;file.seek(offset);int total=0;
        while(total<limit){int n=file.read(out,total,limit-total);if(n<0)break;total+=n;}
    }
}
