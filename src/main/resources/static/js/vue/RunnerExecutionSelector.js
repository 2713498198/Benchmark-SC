import {computed} from '/vendor/vue/vue.esm-browser.prod.js';
import {SvgIcon} from './shared.js';

export default {
  components:{SvgIcon},
  props:{
    modelValue:{type:String,default:''},
    runners:{type:Array,default:()=>[]},
    loading:Boolean,
  },
  emits:['update:modelValue','change'],
  setup(props){
    const selected=computed(()=>props.runners.find(runner=>runner.id===props.modelValue));
    const mode=computed(()=>selected.value?.agents?.sandbox?.enabled?'Docker Agent':'HTTP Agent');
    const image=computed(()=>selected.value?.agents?.sandbox?.image||'');
    return {selected,mode,image};
  },
  template:`
<section class="runner-execution-selector" aria-labelledby="runner-execution-title">
 <div class="runner-execution-head"><div><strong id="runner-execution-title">选择本地 Runner</strong><small>Runner 必须在线，且属于当前登录账号。</small></div><a class="text-link" href="#/runner">管理 Runner <SvgIcon name="arrow" :size="14"/></a></div>
 <select :value="modelValue" :disabled="loading||!runners.length" aria-label="已配对 Runner" @change="$emit('update:modelValue',$event.target.value);$emit('change',$event.target.value)">
  <option value="">{{loading?'正在读取 Runner…':runners.length?'请选择已配对 Runner':'没有已配对的 Runner'}}</option>
  <option v-for="runner in runners" :key="runner.id" :value="runner.id" :disabled="!runner.online">{{runner.displayName}} · {{runner.online?'在线':'离线'}} · {{runner.runnerVersion||'unknown'}}</option>
 </select>
 <p v-if="selected" class="runner-execution-mode"><strong>{{mode}}</strong><span v-if="image"> · {{image}}</span></p>
 <p v-if="!loading&&!runners.some(runner=>runner.online)">还没有在线 Runner，请先<strong>下载、配对并启动本地 Runner</strong>。</p>
</section>`,
};
