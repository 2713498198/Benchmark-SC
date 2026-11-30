import {SvgIcon} from './shared.js';

export default {
  components:{SvgIcon},
  props:{
    href:{type:String,required:true},
    title:{type:String,required:true},
    description:{type:String,required:true},
    label:{type:String,default:'4 步上手'},
  },
  template:`
<a class="module-guide-card" :href="href" :aria-label="'查看'+title">
 <span class="module-guide-icon"><SvgIcon name="book" :size="20"/></span>
 <span class="module-guide-copy">
  <span class="module-guide-kicker">{{label}}</span>
  <strong>{{title}}</strong>
  <small>{{description}}</small>
 </span>
 <SvgIcon class="module-guide-arrow" name="arrow" :size="17"/>
</a>`,
};
