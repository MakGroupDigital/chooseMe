package com.chooseme.app;

import android.util.Base64;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

/** No path, URI, network, hardware permission, or external storage APIs exposed. */
@CapacitorPlugin(name="ChooseMeLocalMusic")
public final class ChooseMeLocalMusicPlugin extends Plugin {
    private static final int CHUNK=192*1024;
    private static final long OUTPUT_LIMIT=100L*1024*1024;
    private static final long MIN_FREE=512L*1024*1024;
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private Job job;
    private static final class Job {
        final String id,mode;final File dir,video,music,output;final AtomicBoolean cancelled=new AtomicBoolean();
        volatile boolean running=false,ready=false;
        Job(String id,String mode,File dir){this.id=id;this.mode=mode;this.dir=dir;video=new File(dir,"video.input");music=new File(dir,"music.input");output=new File(dir,"prepare".equals(mode)?"result.wav":"result.mp4");}
    }
    @Override public void load(){
        File root=new File(getContext().getCacheDir(),"chooseme-local-audio-v1");
        File[] children=root.listFiles();
        if(children!=null)for(File child:children)if(child.getName().matches("[A-Fa-f0-9-]{36}")&&System.currentTimeMillis()-child.lastModified()>24*3600*1000L)cleanDirectory(child);
    }
    private synchronized Job getJob(PluginCall call){
        String id=call.getString("jobId");if(job==null||id==null||!job.id.equals(id)){call.reject("JOB_NOT_FOUND");return null;}return job;
    }
    private static JSObject result(String id){JSObject result=new JSObject();result.put("jobId",id);return result;}
    @PluginMethod public synchronized void openJob(PluginCall call){
        try{
            String mode=call.getString("mode");
            if(!"prepare".equals(mode)&&!"mix".equals(mode)){call.reject("INVALID_MODE");return;}
            if(job!=null){call.reject("EDIT_BUSY");return;}
            File root=new File(getContext().getCacheDir(),"chooseme-local-audio-v1");if(!root.exists()&&!root.mkdirs())throw new IOException("CACHE_UNAVAILABLE");
            if(root.getUsableSpace()<MIN_FREE)throw new IOException("DISK_SPACE");
            String id=UUID.randomUUID().toString();File dir=new File(root,id);if(!dir.mkdir())throw new IOException("CACHE_UNAVAILABLE");
            job=new Job(id,mode,dir);call.resolve(result(id));
        }catch(IOException ex){call.reject(safe(ex));}
    }
    @PluginMethod public synchronized void append(PluginCall call){
        Job j=getJob(call);if(j==null)return;
        if(j.running||j.ready||j.cancelled.get()){call.reject("JOB_STATE");return;}
        try{
            String part=call.getString("part"),data=call.getString("data");Integer offset=call.getInt("offset");
            File file="music".equals(part)?j.music:"video".equals(part)&&"mix".equals(j.mode)?j.video:null;
            if(file==null||data==null||offset==null||offset<0||offset!=file.length()||data.length()>((CHUNK+2)/3)*4||!data.matches("[A-Za-z0-9+/=]+"))throw new IOException("INVALID_CHUNK");
            byte[] decoded=Base64.decode(data,Base64.NO_WRAP);
            int max=file==j.music?LocalAudioEngine.MAX_MUSIC_BYTES:LocalAudioEngine.MAX_VIDEO_BYTES;
            if(decoded.length==0||decoded.length>CHUNK||(long)offset+decoded.length>max)throw new IOException("INPUT_SIZE");
            try(FileOutputStream out=new FileOutputStream(file,true)){out.write(decoded);}
            JSObject r=result(j.id);r.put("nextOffset",offset+decoded.length);call.resolve(r);
        }catch(Exception ex){call.reject(safe(ex));}
    }
    @PluginMethod public synchronized void execute(PluginCall call){
        Job j=getJob(call);if(j==null)return;
        if(j.running||j.ready||j.cancelled.get()||j.music.length()==0||"mix".equals(j.mode)&&j.video.length()==0){call.reject("JOB_STATE");return;}
        Double start=call.getDouble("start",0d),length=call.getDouble("length",0d),original=call.getDouble("volumeOriginal",1d),music=call.getDouble("volumeMusic",1d);
        j.running=true;
        worker.execute(()->{
            try{
                LocalAudioEngine engine=new LocalAudioEngine(j.cancelled);
                File rawMusic=new File(j.dir,"music.pcm"),rawOriginal=new File(j.dir,"original.pcm");
                double duration=0;
                if("prepare".equals(j.mode))duration=engine.prepare(j.music,rawMusic,j.output);
                else engine.mix(j.video,j.music,rawOriginal,rawMusic,j.output,start,length,original,music);
                if(j.cancelled.get())throw new IOException("CANCELLED");
                long bytes=j.output.length();
                if(bytes<=0||bytes>OUTPUT_LIMIT)throw new IOException("OUTPUT_SIZE");
                synchronized(this){
                    if(j.cancelled.get())throw new IOException("CANCELLED");
                    j.ready=true;j.running=false;
                }
                // Inputs and PCM intermediates never remain once output is ready.
                rawMusic.delete();rawOriginal.delete();j.video.delete();j.music.delete();
                JSObject r=result(j.id);r.put("size",bytes);r.put("mimeType","prepare".equals(j.mode)?"audio/wav":"video/mp4");
                if("prepare".equals(j.mode))r.put("duration",duration);
                call.resolve(r);
            }catch(Exception ex){
                synchronized(this){j.running=false;j.cancelled.set(true);if(job==j)job=null;}
                cleanDirectory(j.dir);call.reject(safe(ex));
            }
        });
    }
    @PluginMethod public synchronized void readOutput(PluginCall call){
        Job j=getJob(call);if(j==null)return;
        Integer offset=call.getInt("offset");
        if(!j.ready||j.running||j.cancelled.get()||offset==null||offset<0||offset>j.output.length()){call.reject("JOB_STATE");return;}
        try(RandomAccessFile in=new RandomAccessFile(j.output,"r")){
            in.seek(offset);int length=(int)Math.min(CHUNK,in.length()-offset);byte[] data=new byte[length];in.readFully(data);
            JSObject r=result(j.id);r.put("data",Base64.encodeToString(data,Base64.NO_WRAP));r.put("nextOffset",offset+length);r.put("done",offset+length==in.length());call.resolve(r);
        }catch(IOException ex){call.reject("OUTPUT_READ_FAILED");}
    }
    @PluginMethod public synchronized void cancel(PluginCall call){
        Job j=getJob(call);if(j==null)return;cancelJob(j);call.resolve();
    }
    @PluginMethod public synchronized void close(PluginCall call){
        Job j=getJob(call);if(j==null)return;cancelJob(j);call.resolve();
    }
    private void cancelJob(Job j){
        j.cancelled.set(true);
        if(!j.running){if(job==j)job=null;cleanDirectory(j.dir);}
    }
    @Override protected synchronized void handleOnDestroy(){
        if(job!=null)cancelJob(job);
        worker.shutdownNow();
    }
    private static void cleanDirectory(File dir){
        // Never recurse through arbitrary names or locations; these are fixed
        // job-private files. Unknown files are left alone; no user data removed.
        for(String f:new String[]{"video.input","music.input","music.pcm","original.pcm","result.wav","result.mp4","transcoded.mp4"})new File(dir,f).delete();
        dir.delete();
    }
    private static String safe(Exception error){
        String m=error.getMessage();
        Set<String> codes=new HashSet<>(Arrays.asList("CANCELLED","CODEC_TIMEOUT","DURATION_UNKNOWN","DURATION_LIMIT","AUDIO_TRACK_MISSING","AUDIO_EMPTY","AUDIO_FORMAT","PCM_FORMAT","PCM_ENCODING","VIDEO_TRACK_MISSING","VIDEO_CODEC_REQUIRES_TRANSCODE","VIDEO_TRANSCODE_FAILED","VIDEO_TRANSCODE_LIMIT","VIDEO_EMPTY","ORIENTATION_INVALID","ENCODER_FORMAT_CHANGED","ENCODER_BUFFER","OUTPUT_INVALID","OUTPUT_SIZE","OUTPUT_READ_FAILED","TRIM_RANGE","MIX_OPTIONS","GAIN_INVALID","PCM_LENGTH","DISK_SPACE","CACHE_UNAVAILABLE","INVALID_CHUNK","INPUT_SIZE","VIDEO_SAMPLE_TOO_LARGE","VIDEO_SAMPLE_INVALID"));
        return m!=null&&codes.contains(m)?m:"LOCAL_MEDIA_FAILED";
    }
}
