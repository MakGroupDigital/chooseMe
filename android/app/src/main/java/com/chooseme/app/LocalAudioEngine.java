package com.chooseme.app;

import android.media.*;
import android.os.Build;
import android.view.Surface;
import java.io.*;
import java.nio.*;
import java.util.concurrent.atomic.AtomicBoolean;

/** Android system codecs only. All Files come from the private job directory. */
final class LocalAudioEngine {
    static final int MAX_VIDEO_SECONDS=180;
    static final int MAX_MUSIC_SECONDS=300;
    static final int MAX_VIDEO_BYTES=100*1024*1024;
    static final int MAX_MUSIC_BYTES=100*1024*1024;
    static final long CODEC_POLL_US=10000;
    private static final long DEADLINE_MS=180000;
    private final AtomicBoolean cancelled;
    LocalAudioEngine(AtomicBoolean cancelled){this.cancelled=cancelled;}
    private void check(long start)throws IOException{if(cancelled.get()||Thread.currentThread().isInterrupted())throw new IOException("CANCELLED");if(android.os.SystemClock.elapsedRealtime()-start>DEADLINE_MS)throw new IOException("CODEC_TIMEOUT");}
    private static int track(MediaExtractor ex,String prefix){for(int i=0;i<ex.getTrackCount();i++){String mime=ex.getTrackFormat(i).getString(MediaFormat.KEY_MIME);if(mime!=null&&mime.startsWith(prefix))return i;}return -1;}
    private static long duration(MediaFormat f,int max)throws IOException{
        if(!f.containsKey(MediaFormat.KEY_DURATION))throw new IOException("DURATION_UNKNOWN");
        long d=f.getLong(MediaFormat.KEY_DURATION);
        if(d<=0||d>(long)max*1000000)throw new IOException("DURATION_LIMIT");return d;
    }
    private static int framesUs(long us){return (int)Math.round(us*LocalAudioPcm.RATE/1000000.0);}
    double prepare(File source,File raw,File wav)throws Exception {
        int frames=decode(source,raw,-1,MAX_MUSIC_SECONDS,0,false);
        if(frames<=0)throw new IOException("AUDIO_EMPTY");
        LocalAudioPcm.writeWav(raw,wav,frames);
        return frames/(double)LocalAudioPcm.RATE;
    }
    private int decode(File input,File output,long timelineOrigin,int maxSeconds,int targetFrames,boolean allowMissing)throws Exception {
        MediaExtractor ex=new MediaExtractor();MediaCodec decoder=null;
        final long started=android.os.SystemClock.elapsedRealtime();
        try(RandomAccessFile out=new RandomAccessFile(output,"rw")){
            ex.setDataSource(input.getAbsolutePath());
            int index=track(ex,"audio/");
            if(index<0){if(allowMissing){out.setLength((long)targetFrames*LocalAudioPcm.FRAME_BYTES);return targetFrames;}throw new IOException("AUDIO_TRACK_MISSING");}
            MediaFormat source=ex.getTrackFormat(index);long lengthUs=duration(source,maxSeconds);
            int limit=targetFrames>0?targetFrames:Math.min(LocalAudioPcm.frames(maxSeconds),framesUs(lengthUs)+LocalAudioPcm.RATE);
            ex.selectTrack(index);long first=ex.getSampleTime();
            if(first<0)throw new IOException("AUDIO_EMPTY");
            long origin=timelineOrigin<0?first:timelineOrigin;
            String mime=source.getString(MediaFormat.KEY_MIME);
            if(mime==null)throw new IOException("AUDIO_FORMAT");
            decoder=MediaCodec.createDecoderByType(mime);
            decoder.configure(source,null,null,0);decoder.start();
            boolean inEnd=false,outEnd=false;int maxFrame=0,rate=source.getInteger(MediaFormat.KEY_SAMPLE_RATE),channels=source.getInteger(MediaFormat.KEY_CHANNEL_COUNT),encoding=AudioFormat.ENCODING_PCM_16BIT;
            MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
            while(!outEnd){
                check(started);
                if(!inEnd){
                    int i=decoder.dequeueInputBuffer(CODEC_POLL_US);
                    if(i>=0){ByteBuffer buf=decoder.getInputBuffer(i);if(buf==null)throw new IOException("DECODER_INPUT");buf.clear();int size=ex.readSampleData(buf,0);
                        if(size<0){decoder.queueInputBuffer(i,0,0,0,MediaCodec.BUFFER_FLAG_END_OF_STREAM);inEnd=true;}
                        else{long pts=ex.getSampleTime();decoder.queueInputBuffer(i,0,size,pts,0);ex.advance();}
                    }
                }
                int o=decoder.dequeueOutputBuffer(info,CODEC_POLL_US);
                if(o==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){
                    MediaFormat f=decoder.getOutputFormat();
                    rate=f.getInteger(MediaFormat.KEY_SAMPLE_RATE);channels=f.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                    encoding=f.containsKey(MediaFormat.KEY_PCM_ENCODING)?f.getInteger(MediaFormat.KEY_PCM_ENCODING):AudioFormat.ENCODING_PCM_16BIT;
                }else if(o>=0){
                    try{
                        if(info.size>0&&(info.flags&MediaCodec.BUFFER_FLAG_CODEC_CONFIG)==0){
                            ByteBuffer b=decoder.getOutputBuffer(o);
                            if(b==null||channels<1||channels>2||rate<8000||rate>192000)throw new IOException("AUDIO_FORMAT");
                            b.position(info.offset);b.limit(info.offset+info.size);
                            int bytesPerSample=encoding==AudioFormat.ENCODING_PCM_16BIT?2:encoding==AudioFormat.ENCODING_PCM_FLOAT?4:0;
                            if(bytesPerSample==0||info.size%(bytesPerSample*channels)!=0)throw new IOException("PCM_FORMAT");
                            int sourceFrames=info.size/(bytesPerSample*channels);
                            int targetCount=(int)Math.round(sourceFrames*(double)LocalAudioPcm.RATE/rate);
                            long startFrame=Math.round((info.presentationTimeUs-origin)*(double)LocalAudioPcm.RATE/1000000);
                            byte[] pcm=LocalAudioPcm.resample(b.slice(),rate,channels,encoding,targetCount);
                            int skip=(int)Math.min(targetCount,Math.max(0,-startFrame));
                            long targetStart=Math.max(0,startFrame);
                            int count=(int)Math.max(0,Math.min(targetCount-skip,limit-targetStart));
                            if(count>0){out.seek(targetStart*LocalAudioPcm.FRAME_BYTES);out.write(pcm,skip*LocalAudioPcm.FRAME_BYTES,count*LocalAudioPcm.FRAME_BYTES);maxFrame=(int)Math.max(maxFrame,targetStart+count);}
                        }
                    }finally{decoder.releaseOutputBuffer(o,false);}
                    if((info.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0)outEnd=true;
                }
            }
            int frames=targetFrames>0?targetFrames:maxFrame;
            if(frames<=0&&!allowMissing)throw new IOException("AUDIO_EMPTY");
            out.setLength((long)frames*LocalAudioPcm.FRAME_BYTES);return frames;
        }finally{
            if(decoder!=null){try{decoder.stop();}catch(RuntimeException ignored){}decoder.release();}
            ex.release();
        }
    }
    void mix(File video,File music,File originalRaw,File musicRaw,File output,double startSeconds,double lengthSeconds,double originalGain,double musicGain)throws Exception{
        int musicStart=LocalAudioPcm.frames(startSeconds),requestedLength=LocalAudioPcm.frames(lengthSeconds);
        if(requestedLength<=0||!Double.isFinite(originalGain)||!Double.isFinite(musicGain)||Math.min(originalGain,musicGain)<0||Math.max(originalGain,musicGain)>1)throw new IOException("MIX_OPTIONS");
        MediaExtractor vx=new MediaExtractor();
        MediaCodec encoder=null;MediaMuxer mux=null;boolean muxStarted=false;
        final long started=android.os.SystemClock.elapsedRealtime();
        try{
            vx.setDataSource(video.getAbsolutePath());int index=track(vx,"video/");if(index<0)throw new IOException("VIDEO_TRACK_MISSING");
            MediaFormat vf=vx.getTrackFormat(index);String mime=vf.getString(MediaFormat.KEY_MIME);
            // AVC/HEVC are copied unchanged. Other video codecs use the local
            // system decoder -> encoder surface pipeline instead of faking mix.
            long videoUs=duration(vf,MAX_VIDEO_SECONDS);int outputFrames=framesUs(videoUs);
            int rotate=rotation(video);
            vx.selectTrack(index);long originalOrigin=vx.getSampleTime();if(originalOrigin<0)throw new IOException("VIDEO_EMPTY");
            long videoOrigin=originalOrigin;
            if(!"video/avc".equals(mime)&&!("video/hevc".equals(mime)&&Build.VERSION.SDK_INT>=26)){
                File converted=new File(output.getParentFile(),"transcoded.mp4");
                transcodeVideo(video,converted,rotate,started);
                vx.release();vx=new MediaExtractor();vx.setDataSource(converted.getAbsolutePath());
                index=track(vx,"video/");if(index<0)throw new IOException("VIDEO_TRANSCODE_FAILED");
                vf=vx.getTrackFormat(index);
                if(!"video/avc".equals(vf.getString(MediaFormat.KEY_MIME))||Math.abs(duration(vf,MAX_VIDEO_SECONDS)-videoUs)>250000)throw new IOException("VIDEO_TRANSCODE_FAILED");
                vx.selectTrack(index);videoOrigin=vx.getSampleTime();if(videoOrigin<0)throw new IOException("VIDEO_TRANSCODE_FAILED");
            }
            decode(video,originalRaw,originalOrigin,MAX_VIDEO_SECONDS,outputFrames,true);
            // The native preparation produces exact PCM WAV. Bypass a redundant
            // device-specific raw decoder for this known format; other audio still
            // follows the platform decoder.
            int musicFrames=preparedWave(music,musicRaw,started);
            if(musicFrames<0)musicFrames=decode(music,musicRaw,-1,MAX_MUSIC_SECONDS,0,false);
            if(musicStart>=musicFrames||requestedLength>musicFrames-musicStart+1)throw new IOException("TRIM_RANGE");
            int musicLength=Math.min(outputFrames,Math.min(requestedLength,musicFrames-musicStart));
            if(musicLength<=0)throw new IOException("TRIM_RANGE");
            MediaFormat audio=MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC,LocalAudioPcm.RATE,2);
            audio.setInteger(MediaFormat.KEY_AAC_PROFILE,MediaCodecInfo.CodecProfileLevel.AACObjectLC);
            audio.setInteger(MediaFormat.KEY_BIT_RATE,128000);
            audio.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE,16384);
            encoder=MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC);encoder.configure(audio,null,null,MediaCodec.CONFIGURE_FLAG_ENCODE);encoder.start();
            mux=new MediaMuxer(output.getAbsolutePath(),MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            mux.setOrientationHint(rotate);
            int videoTrack=mux.addTrack(vf),audioTrack=-1,position=0;boolean inEnd=false,outEnd=false;
            VideoCopy videoCopy=new VideoCopy(vx,videoOrigin,started);
            MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
            try(RandomAccessFile original=new RandomAccessFile(originalRaw,"r");RandomAccessFile selected=new RandomAccessFile(musicRaw,"r")){
                while(!outEnd){
                    check(started);
                    if(!inEnd){
                        int i=encoder.dequeueInputBuffer(CODEC_POLL_US);
                        if(i>=0){
                            ByteBuffer buffer=encoder.getInputBuffer(i);if(buffer==null)throw new IOException("ENCODER_INPUT");buffer.clear();
                            int count=Math.min(Math.min(buffer.remaining()/4,4096),outputFrames-position);
                            if(position>=outputFrames){encoder.queueInputBuffer(i,0,0,position*1000000L/LocalAudioPcm.RATE,MediaCodec.BUFFER_FLAG_END_OF_STREAM);inEnd=true;}
                            else{if(count<=0)throw new IOException("ENCODER_BUFFER");byte[] pcm=LocalAudioPcm.mixFrames(original,selected,position,count,musicStart,musicLength,originalGain,musicGain);buffer.put(pcm);encoder.queueInputBuffer(i,0,pcm.length,position*1000000L/LocalAudioPcm.RATE,0);position+=count;}
                        }
                    }
                    int o=encoder.dequeueOutputBuffer(info,CODEC_POLL_US);
                    if(o==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){
                        if(muxStarted)throw new IOException("ENCODER_FORMAT_CHANGED");
                        audioTrack=mux.addTrack(encoder.getOutputFormat());mux.start();muxStarted=true;
                        // Video is interleaved with the newly encoded audio below.
                    }else if(o>=0){
                        try{
                            if(info.size>0&&(info.flags&MediaCodec.BUFFER_FLAG_CODEC_CONFIG)==0){
                                if(!muxStarted||audioTrack<0)throw new IOException("MUX_NOT_STARTED");
                                ByteBuffer data=encoder.getOutputBuffer(o);if(data==null)throw new IOException("ENCODER_OUTPUT");
                                data.position(info.offset);data.limit(info.offset+info.size);
                                if(info.presentationTimeUs<0)throw new IOException("ENCODER_TIMESTAMP");
                                videoCopy.writeUntil(mux,videoTrack,info.presentationTimeUs+100000);
                                mux.writeSampleData(audioTrack,data,info);
                            }
                        }finally{encoder.releaseOutputBuffer(o,false);}
                        if((info.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0)outEnd=true;
                    }
                }
            }
            if(!muxStarted)throw new IOException("MUX_EMPTY");
            videoCopy.writeUntil(mux,videoTrack,Long.MAX_VALUE);if(videoCopy.count==0)throw new IOException("VIDEO_EMPTY");
            mux.stop();muxStarted=false;
            if(output.length()<64||output.length()>MAX_VIDEO_BYTES+32L*1024*1024)throw new IOException("OUTPUT_SIZE");
            verifyOutput(output,rotate,videoUs);
            new File(output.getParentFile(),"transcoded.mp4").delete();
        }finally{
            if(encoder!=null){try{encoder.stop();}catch(RuntimeException ignored){}encoder.release();}
            if(mux!=null){if(muxStarted)try{mux.stop();}catch(RuntimeException ignored){}mux.release();}
            vx.release();
        }
    }
    private int preparedWave(File source,File raw,long started)throws IOException{
        if(source.length()<44||source.length()>MAX_MUSIC_BYTES)return -1;
        try(RandomAccessFile in=new RandomAccessFile(source,"r")){
            byte[] header=new byte[44];in.readFully(header);
            ByteBuffer h=ByteBuffer.wrap(header).order(ByteOrder.LITTLE_ENDIAN);
            if(h.getInt(0)!=0x46464952||h.getInt(8)!=0x45564157||h.getInt(12)!=0x20746d66||h.getInt(16)!=16||
               h.getShort(20)!=1||h.getShort(22)!=2||h.getInt(24)!=LocalAudioPcm.RATE||h.getInt(28)!=LocalAudioPcm.RATE*4||
               h.getShort(32)!=4||h.getShort(34)!=16||h.getInt(36)!=0x61746164)return -1;
            long bytes=Integer.toUnsignedLong(h.getInt(40));
            if(bytes<=0||bytes%4!=0||bytes>LocalAudioPcm.frames(MAX_MUSIC_SECONDS)*4L||
               bytes+44!=source.length()||Integer.toUnsignedLong(h.getInt(4))!=bytes+36)throw new IOException("PCM_LENGTH");
            try(OutputStream out=new BufferedOutputStream(new FileOutputStream(raw))){
                byte[] buffer=new byte[65536];long remaining=bytes;
                while(remaining>0){check(started);int count=(int)Math.min(remaining,buffer.length);in.readFully(buffer,0,count);out.write(buffer,0,count);remaining-=count;}
            }
            return (int)(bytes/4);
        }
    }
    /** Real AVC transcode only when container/video codec cannot be copied.
     * Device codec support cannot be assumed. Fail and keep original on any
     * surface/codec/mux error or duration mismatch. No CPU pixel fabrication. */
    private void transcodeVideo(File source,File target,int rotate,long started)throws IOException{
        MediaExtractor ex=new MediaExtractor();MediaCodec decoder=null,encoder=null;Surface surface=null;MediaMuxer mux=null;boolean muxStarted=false;
        try{
            ex.setDataSource(source.getAbsolutePath());int track=track(ex,"video/");if(track<0)throw new IOException("VIDEO_TRANSCODE_FAILED");
            MediaFormat input=ex.getTrackFormat(track);String mime=input.getString(MediaFormat.KEY_MIME);
            int width=input.getInteger(MediaFormat.KEY_WIDTH),height=input.getInteger(MediaFormat.KEY_HEIGHT);
            if(width<2||height<2||width>1920||height>1920||(width&1)!=0||(height&1)!=0||mime==null)throw new IOException("VIDEO_TRANSCODE_LIMIT");
            int fps=input.containsKey(MediaFormat.KEY_FRAME_RATE)?input.getInteger(MediaFormat.KEY_FRAME_RATE):30;
            fps=Math.max(15,Math.min(60,fps));
            MediaFormat format=MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC,width,height);
            format.setInteger(MediaFormat.KEY_COLOR_FORMAT,MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
            format.setInteger(MediaFormat.KEY_BIT_RATE,Math.max(750000,Math.min(8000000,width*height*3)));
            format.setInteger(MediaFormat.KEY_FRAME_RATE,fps);format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL,1);
            if(Build.VERSION.SDK_INT>=29)format.setInteger(MediaFormat.KEY_MAX_B_FRAMES,0);
            encoder=MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC);encoder.configure(format,null,null,MediaCodec.CONFIGURE_FLAG_ENCODE);
            surface=encoder.createInputSurface();encoder.start();
            // Keep pixels in their encoded orientation; mux carries the original
            // rotation separately. Do not apply the metadata twice.
            input.setInteger(MediaFormat.KEY_ROTATION,0);
            decoder=MediaCodec.createDecoderByType(mime);decoder.configure(input,surface,null,0);decoder.start();
            ex.selectTrack(track);long origin=ex.getSampleTime();if(origin<0)throw new IOException("VIDEO_EMPTY");
            mux=new MediaMuxer(target.getAbsolutePath(),MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);mux.setOrientationHint(rotate);
            boolean inputEos=false,decoderEos=false,encoderEos=false;int outTrack=-1,rendered=0,written=0;
            long firstOutput=-1,lastOutput=-1;MediaCodec.BufferInfo di=new MediaCodec.BufferInfo(),ei=new MediaCodec.BufferInfo();
            while(!encoderEos){
                check(started);
                // Drain output first to avoid filling the encoder input surface.
                int e=encoder.dequeueOutputBuffer(ei,CODEC_POLL_US);
                if(e==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){if(muxStarted)throw new IOException("VIDEO_TRANSCODE_FAILED");outTrack=mux.addTrack(encoder.getOutputFormat());mux.start();muxStarted=true;}
                else if(e>=0){
                    try{
                        if(ei.size>0&&(ei.flags&MediaCodec.BUFFER_FLAG_CODEC_CONFIG)==0){
                            if(!muxStarted||outTrack<0)throw new IOException("VIDEO_TRANSCODE_FAILED");
                            ByteBuffer b=encoder.getOutputBuffer(e);if(b==null)throw new IOException("VIDEO_TRANSCODE_FAILED");
                            if(firstOutput<0)firstOutput=ei.presentationTimeUs;
                            ei.presentationTimeUs-=firstOutput;
                            if(ei.presentationTimeUs<0||ei.presentationTimeUs<lastOutput)throw new IOException("VIDEO_TRANSCODE_FAILED");
                            b.position(ei.offset);b.limit(ei.offset+ei.size);mux.writeSampleData(outTrack,b,ei);lastOutput=ei.presentationTimeUs;written++;
                        }
                    }finally{encoder.releaseOutputBuffer(e,false);}
                    if((ei.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0)encoderEos=true;
                }
                if(!decoderEos){
                    int d=decoder.dequeueOutputBuffer(di,CODEC_POLL_US);
                    if(d>=0){
                        boolean render=di.size>0&&(di.flags&MediaCodec.BUFFER_FLAG_CODEC_CONFIG)==0;
                        if(render){long pts=di.presentationTimeUs-origin;if(pts<0)throw new IOException("VIDEO_TRANSCODE_FAILED");decoder.releaseOutputBuffer(d,pts*1000L);rendered++;}
                        else decoder.releaseOutputBuffer(d,false);
                        if((di.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0){decoderEos=true;encoder.signalEndOfInputStream();}
                    }
                }
                if(!inputEos){
                    int i=decoder.dequeueInputBuffer(CODEC_POLL_US);
                    if(i>=0){ByteBuffer b=decoder.getInputBuffer(i);if(b==null)throw new IOException("VIDEO_TRANSCODE_FAILED");b.clear();int n=ex.readSampleData(b,0);
                        if(n<0){decoder.queueInputBuffer(i,0,0,0,MediaCodec.BUFFER_FLAG_END_OF_STREAM);inputEos=true;}
                        else{if((ex.getSampleFlags()&MediaExtractor.SAMPLE_FLAG_ENCRYPTED)!=0)throw new IOException("VIDEO_TRANSCODE_FAILED");decoder.queueInputBuffer(i,0,n,ex.getSampleTime(),0);ex.advance();}
                    }
                }
            }
            if(!muxStarted||rendered<=0||written<=0||Math.abs(rendered-written)>1)throw new IOException("VIDEO_TRANSCODE_FAILED");
            mux.stop();muxStarted=false;
            if(target.length()<64||target.length()>MAX_VIDEO_BYTES||rotation(target)!=rotate)throw new IOException("VIDEO_TRANSCODE_FAILED");
        }catch(RuntimeException exn){throw new IOException("VIDEO_TRANSCODE_FAILED");}
        finally{
            if(decoder!=null){try{decoder.stop();}catch(RuntimeException ignored){}decoder.release();}
            if(encoder!=null){try{encoder.stop();}catch(RuntimeException ignored){}encoder.release();}
            if(surface!=null)surface.release();
            if(mux!=null){if(muxStarted)try{mux.stop();}catch(RuntimeException ignored){}mux.release();}
            ex.release();
        }
    }
    private static int rotation(File video)throws IOException{
        MediaMetadataRetriever r=new MediaMetadataRetriever();try{r.setDataSource(video.getAbsolutePath());String v=r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION);
            int angle=v==null?0:Integer.parseInt(v);if(angle!=0&&angle!=90&&angle!=180&&angle!=270)throw new IOException("ORIENTATION_INVALID");return angle;
        }catch(RuntimeException e){throw new IOException("ORIENTATION_INVALID");}finally{r.release();}
    }
    private final class VideoCopy {
        private final MediaExtractor ex;private final long origin,started;
        private final ByteBuffer buffer=ByteBuffer.allocateDirect(16*1024*1024);
        private final MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
        private long last=-1;private boolean ended=false;int count=0;
        VideoCopy(MediaExtractor ex,long origin,long started){this.ex=ex;this.origin=origin;this.started=started;}
        void writeUntil(MediaMuxer mux,int track,long presentationLimit)throws IOException{
            while(!ended){
                check(started);
                long raw=ex.getSampleTime();if(raw<0){ended=true;break;}
                long pts=raw-origin;if(pts>presentationLimit)break;
                buffer.clear();int size=ex.readSampleData(buffer,0);if(size<0){ended=true;break;}
                if(size>buffer.capacity())throw new IOException("VIDEO_SAMPLE_TOO_LARGE");
                int flags=ex.getSampleFlags();
                if(pts<0||(flags&MediaExtractor.SAMPLE_FLAG_ENCRYPTED)!=0||(Build.VERSION.SDK_INT>=26&&(flags&MediaExtractor.SAMPLE_FLAG_PARTIAL_FRAME)!=0)||(Build.VERSION.SDK_INT<25&&pts<last))throw new IOException("VIDEO_SAMPLE_INVALID");
                info.set(0,size,pts,(flags&MediaExtractor.SAMPLE_FLAG_SYNC)!=0?MediaCodec.BUFFER_FLAG_KEY_FRAME:0);
                buffer.position(0);buffer.limit(size);mux.writeSampleData(track,buffer,info);last=pts;count++;
                if(!ex.advance()){ended=true;break;}
            }
        }
    }
    private static void verifyOutput(File output,int expectedRotation,long expectedDuration)throws IOException{
        MediaExtractor check=new MediaExtractor();try{
            check.setDataSource(output.getAbsolutePath());int a=track(check,"audio/"),v=track(check,"video/");
            if(a<0||v<0||!MediaFormat.MIMETYPE_AUDIO_AAC.equals(check.getTrackFormat(a).getString(MediaFormat.KEY_MIME))||rotation(output)!=expectedRotation)throw new IOException("OUTPUT_INVALID");
            long vd=duration(check.getTrackFormat(v),MAX_VIDEO_SECONDS+1),ad=duration(check.getTrackFormat(a),MAX_VIDEO_SECONDS+1);
            if(Math.abs(vd-expectedDuration)>250000||Math.abs(ad-expectedDuration)>250000)throw new IOException("OUTPUT_INVALID");
            check.selectTrack(a);if(check.getSampleTime()<0)throw new IOException("OUTPUT_INVALID");check.unselectTrack(a);
            check.selectTrack(v);check.seekTo(0,MediaExtractor.SEEK_TO_CLOSEST_SYNC);if(check.getSampleTime()<0)throw new IOException("OUTPUT_INVALID");
        }finally{check.release();}
    }
}
