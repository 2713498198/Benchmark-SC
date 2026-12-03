import {computed} from '/vendor/vue/vue.esm-browser.prod.js';
import {useApp,SvgIcon} from './shared.js';

export default {
  components:{SvgIcon},
  props:{
    modelValue:{type:String,required:true},
    runners:{type:Array,default:()=>[]},
    dockerRuntime:{type:Object,default:()=>({})},
    sources:{type:Array,default:()=>[]},
  },
  emits:['update:modelValue','change'],
  setup(props,{emit}){
    const app=useApp();
    const onlineRunners=computed(()=>props.runners.filter(runner=>runner.online));
    const sourceDefinitions=computed(()=>props.sources?.length?props.sources:app.state.executionSources);
    const capability=id=>sourceDefinitions.value.find(source=>source?.id===id);
    const dockerState=computed(()=>{
      const capabilityState=capability('docker')?.state;
      if(capabilityState==='disabled'||props.dockerRuntime?.state==='disabled'||props.dockerRuntime?.dockerEnabled===false&&props.dockerRuntime?.message&&props.dockerRuntime.message!=='正在检查 Docker 环境'){
        return 'disabled';
      }
      if(props.dockerRuntime?.state==='checking'||props.dockerRuntime?.checking||props.dockerRuntime?.message==='正在检查 Docker 环境'){
        return 'checking';
      }
      return props.dockerRuntime?.dockerAvailable?'available':'unavailable';
    });
    const options=computed(()=>{
      const availableSources=[
        {
          value:'local',
          icon:'terminal',
          title:'Agent HTTP 服务',
          description:'网站直接连接本机或可访问的 Agent HTTP 服务。',
          note:'适合 Agent 开发和接口调试',
          available:true,
        },
        {
          value:'runner',
          icon:'server',
          title:'本地 Runner',
          description:'Local Runner 在用户电脑中调用 HTTP Agent，或按任务启动本机 Docker Agent。',
          note:onlineRunners.value.length?`${onlineRunners.value.length} 个 Runner 在线`:'尚未配对在线 Runner',
          available:onlineRunners.value.length>0,
          actionHref:'#/runner',
          actionLabel:'管理本地 Runner',
        },
      ];
      const dockerCapability=capability('docker');
      if(dockerCapability?.supported){
        const dockerMessages={
          checking:'正在检查 Docker 环境',
          available:'Docker Engine 已连接',
          unavailable:'Docker Engine 不可用',
          disabled:'本部署未启用服务器 Docker',
        };
        availableSources.push({
          value:'docker',
          icon:'cube',
          title:'服务器 Docker 沙箱',
          description:'本机 sandbox 部署中由网站为本次测评创建受限的临时 Agent 容器。',
          note:dockerMessages[dockerState.value],
          available:dockerState.value==='available',
          checking:dockerState.value==='checking',
          actionHref:'#/runner',
          actionLabel:'改用本地 Runner',
        });
      }
      return availableSources;
    });
    function choose(value,available){
      if(!available||value===props.modelValue)return;
      emit('update:modelValue',value);
      emit('change',value);
    }
    return {options,choose};
  },
  template:`
<fieldset class="execution-source-picker">
 <legend>执行来源</legend>
 <div class="execution-source-grid">
  <div v-for="option in options" :key="option.value" class="execution-source-item">
   <label class="execution-source-option" :class="{active:modelValue===option.value,disabled:!option.available,checking:option.checking}">
    <input type="radio" name="execution-source" :value="option.value" :checked="modelValue===option.value" :disabled="!option.available" :data-execution-source="option.value" @change="choose(option.value,option.available)">
    <span class="execution-source-icon"><SvgIcon :name="option.icon" :size="21"/></span>
    <span class="execution-source-copy"><strong>{{option.title}}</strong><small>{{option.description}}</small><em :role="option.checking?'status':null">{{option.note}}</em></span>
    <span v-if="modelValue===option.value" class="execution-source-check"><SvgIcon name="check" :size="15"/></span>
   </label>
   <a v-if="!option.available&&option.actionHref&&!option.checking" class="execution-source-fix" :href="option.actionHref" :data-execution-source-fix="option.value">{{option.actionLabel}} <SvgIcon name="arrow" :size="14"/></a>
  </div>
 </div>
</fieldset>`,
};
